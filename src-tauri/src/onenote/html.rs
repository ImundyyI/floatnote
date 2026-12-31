//! Renders a OneNote page as the HTML that the editor reads.
//!
//! OneNote places boxes freely on a canvas, and the editor has one column. The boxes are written
//! one after another from top to bottom, keeping structure and dropping fonts and positions.

use super::{ink::Drawing, math};
use base64::{prelude::BASE64_STANDARD, Engine};
use parser::contents::{
    Content, EmbeddedFile, Image, NoteTag, OutlineElement, OutlineItem, RichText, Table,
};
use parser::page::{Page, PageContent};
use parser::property::common::ColorRef;
use parser::property::rich_text::ParagraphStyling;
use std::io::Read;

/// What kind of list a paragraph belongs to.
#[derive(Clone, Copy, PartialEq)]
enum ListKind {
    /// Not in a list.
    None,
    /// A bullet list.
    Bullet,
    /// A numbered list.
    Numbered,
    /// Checkboxes, from OneNote's to-do tags.
    Task,
}

/// Collects what a page leaves out while it is rendered.
#[derive(Default)]
struct Renderer {
    /// One line for each thing that was left out.
    skipped: Vec<String>,
}

/// Renders a page, and lists what had to be left out.
pub fn render_page(page: &Page) -> (String, Vec<String>) {
    let mut renderer = Renderer::default();
    let mut blocks: Vec<(f32, String)> = Vec::new();
    // Handwriting arrives as many small pieces, which only make sense together.
    let mut drawing = Drawing::default();
    let mut drawing_top = f32::INFINITY;

    for content in page.contents() {
        match content {
            PageContent::Outline(outline) => {
                let html = renderer.items(outline.items());
                blocks.push((outline.offset_vertical().unwrap_or_default(), html));
            }
            PageContent::Image(image) => {
                let html = renderer.image(image);
                blocks.push((image.offset_vertical().unwrap_or_default(), html));
            }
            PageContent::EmbeddedFile(file) => {
                let html = renderer.file(file);
                blocks.push((file.offset_vertical().unwrap_or_default(), html));
            }
            PageContent::Ink(ink) => {
                drawing_top = drawing_top.min(ink.offset_vertical().unwrap_or_default());
                drawing.add_page_ink(ink);
            }
            PageContent::Unknown => renderer.skipped.push("an unknown item was left out".into()),
        }
    }
    if let Some(html) = drawing.into_html() {
        blocks.push((drawing_top, html));
    }
    blocks.sort_by(|(a, _), (b, _)| a.total_cmp(b));
    let html = blocks.into_iter().map(|(_, html)| html).collect();
    (html, renderer.skipped)
}

impl Renderer {
    /// Renders outline items, putting neighbouring list entries into one list.
    fn items(&mut self, items: &[OutlineItem]) -> String {
        let mut elements = Vec::new();
        flatten(items, &mut elements);

        let mut html = String::new();
        let mut open = ListKind::None;
        for element in elements {
            let kind = list_kind(element);
            if kind != open {
                html.push_str(closing_tag(open));
                html.push_str(&opening_tag(kind, element));
                open = kind;
            }
            html.push_str(&self.element(element, kind));
        }
        html + closing_tag(open)
    }

    /// Renders one paragraph or list entry, with everything indented below it.
    fn element(&mut self, element: &OutlineElement, kind: ListKind) -> String {
        let in_list = kind != ListKind::None;
        let contents = self.contents(element.contents(), in_list);
        let children = self.items(element.children());
        if !in_list {
            return contents + &children;
        }
        // The editor needs every list entry to begin with a paragraph.
        let filler = if contents.starts_with("<p>") {
            ""
        } else {
            "<p></p>"
        };
        let tag = match kind {
            ListKind::Task => {
                let done = is_done(element);
                format!(r#"<li data-type="taskItem" data-checked="{done}">"#)
            }
            _ => "<li>".into(),
        };
        format!("{tag}{filler}{contents}{children}</li>")
    }

    /// Renders the contents of a paragraph.
    fn contents(&mut self, contents: &[Content], in_list: bool) -> String {
        contents
            .iter()
            .map(|content| match content {
                Content::RichText(text) => self.paragraph(text, in_list),
                Content::Table(table) => self.table(table),
                Content::Image(image) => self.image(image),
                Content::EmbeddedFile(file) => self.file(file),
                Content::Ink(ink) => {
                    let mut drawing = Drawing::default();
                    drawing.add_page_ink(ink);
                    drawing.into_html().unwrap_or_default()
                }
                Content::Unknown => {
                    self.skipped.push("an unknown item was left out".into());
                    String::new()
                }
            })
            .collect()
    }

    /// Renders a line of text as a paragraph, heading, equation or drawing.
    fn paragraph(&mut self, text: &RichText, in_list: bool) -> String {
        if !text.embedded_objects().is_empty() {
            let mut drawing = Drawing::default();
            drawing.add_inline(text.embedded_objects());
            return drawing.into_html().unwrap_or_default();
        }

        let mut html = String::new();
        for tag in text.note_tags().iter().filter(|tag| !is_checkbox(tag)) {
            if let Some(label) = tag
                .definition()
                .map(|d| d.label())
                .filter(|l| !l.is_empty())
            {
                html.push_str(&format!("<mark>{}</mark> ", escape(label)));
            }
        }

        let heading = heading_level(text).filter(|_| !in_list);
        // Headings bring their own style, so their formatting would only be noise.
        let paragraph_style = heading.is_none().then(|| text.paragraph_style());
        let mut equation = String::new();
        let mut equations = 0;
        let mut plain = String::new();
        let mut last_equation = String::new();
        for segment in text.text_segments() {
            if let Some(part) = segment.math() {
                equation.push_str(&part.latex);
                if part.is_math_end {
                    last_equation = math::to_latex(&std::mem::take(&mut equation));
                    if !last_equation.is_empty() {
                        equations += 1;
                        html.push_str(&format!(
                            r#"<span data-type="inline-math" data-latex="{}"></span>"#,
                            escape(&last_equation)
                        ));
                    }
                }
                continue;
            }
            plain.push_str(segment.text());
            let mut run = escape(segment.text()).replace(['\u{000B}', '\n', '\r'], "<br>");
            if run.is_empty() {
                continue;
            }
            run = styled(run, segment.style(), paragraph_style);
            if let Some(url) = segment.hyperlink().map(|link| link.href.as_str()) {
                // Links into OneNote itself lead nowhere here, so keep just their text.
                if ["http://", "https://", "mailto:"]
                    .iter()
                    .any(|p| url.starts_with(p))
                {
                    run = format!(r#"<a href="{}">{run}</a>"#, escape(url));
                }
            }
            html.push_str(&run);
        }

        if equations == 1 && plain.trim().is_empty() && !in_list {
            return format!(
                r#"<div data-type="block-math" data-latex="{}"></div>"#,
                escape(&last_equation)
            );
        }
        match heading {
            Some(level) => format!("<h{level}>{html}</h{level}>"),
            None => format!("<p>{html}</p>"),
        }
    }

    /// Renders a table.
    fn table(&mut self, table: &Table) -> String {
        let mut html = String::from("<table><tbody>");
        for row in table.contents() {
            html.push_str("<tr>");
            for cell in row.contents() {
                let mut contents = self.items(cell.contents());
                if contents.is_empty() {
                    contents.push_str("<p></p>");
                }
                html.push_str(&format!("<td>{contents}</td>"));
            }
            html.push_str("</tr>");
        }
        html + "</tbody></table>"
    }

    /// Renders an image with its data inline. The frontend moves the data to its own store.
    fn image(&mut self, image: &Image) -> String {
        let mut data = Vec::new();
        let read = match image.read() {
            Ok(Some(mut reader)) => reader.read_to_end(&mut data).is_ok(),
            _ => false,
        };
        let Some(kind) = image_type(&data).filter(|_| read) else {
            self.skipped
                .push("a picture was missing or in an unsupported format".into());
            return String::new();
        };
        format!(
            r#"<img alt="{}" src="data:{kind};base64,{}">"#,
            escape(image.alt_text().unwrap_or_default()),
            BASE64_STANDARD.encode(data)
        )
    }

    /// Notes where an attached file was. Attachments themselves are not supported yet.
    fn file(&mut self, file: &EmbeddedFile) -> String {
        let name = file.filename();
        self.skipped
            .push(format!("the attached file \"{name}\" was left out"));
        format!(
            "<p><em>Attached file, not imported: {}</em></p>",
            escape(name)
        )
    }
}

/// Lists the paragraphs of an outline, looking inside groups that only add indentation.
fn flatten<'a>(items: &'a [OutlineItem], elements: &mut Vec<&'a OutlineElement>) {
    for item in items {
        match item {
            OutlineItem::Element(element) => elements.push(element),
            OutlineItem::Group(group) => flatten(group.outlines(), elements),
        }
    }
}

/// The text of a paragraph, if it is one.
fn rich_text(element: &OutlineElement) -> Option<&RichText> {
    element.contents().first().and_then(|c| c.rich_text())
}

/// The paragraph's checkbox, if it has one.
fn checkbox(element: &OutlineElement) -> Option<&NoteTag> {
    rich_text(element)?
        .note_tags()
        .iter()
        .find(|t| is_checkbox(t))
}

/// Whether the paragraph's checkbox is ticked.
fn is_done(element: &OutlineElement) -> bool {
    checkbox(element).is_some_and(|tag| tag.item_status().completed())
}

/// Whether a tag is drawn as a checkbox.
fn is_checkbox(tag: &NoteTag) -> bool {
    // There are over twenty checkbox shapes, and all of them are named that way.
    tag.definition()
        .is_some_and(|d| format!("{:?}", d.shape()).contains("CheckBox"))
}

/// Finds which kind of list a paragraph belongs to.
fn list_kind(element: &OutlineElement) -> ListKind {
    if checkbox(element).is_some() {
        return ListKind::Task;
    }
    match element.list_contents().first() {
        None => ListKind::None,
        // This character stands for the number in a numbered list's format.
        Some(list) if list.list_format().contains(&'\u{FFFD}') => ListKind::Numbered,
        Some(_) => ListKind::Bullet,
    }
}

/// The tag that starts a list.
fn opening_tag(kind: ListKind, first: &OutlineElement) -> String {
    match kind {
        ListKind::None => String::new(),
        ListKind::Bullet => "<ul>".into(),
        ListKind::Task => r#"<ul data-type="taskList">"#.into(),
        ListKind::Numbered => match first.list_contents().first().and_then(|l| l.list_restart()) {
            Some(start) => format!(r#"<ol start="{start}">"#),
            None => "<ol>".into(),
        },
    }
}

/// The tag that ends a list.
fn closing_tag(kind: ListKind) -> &'static str {
    match kind {
        ListKind::None => "",
        ListKind::Bullet | ListKind::Task => "</ul>",
        ListKind::Numbered => "</ol>",
    }
}

/// The heading level of a paragraph, from its style name such as `h1`.
fn heading_level(text: &RichText) -> Option<u8> {
    let level = text.paragraph_style().style_id()?.strip_prefix('h')?;
    level.parse().ok().filter(|level| (1..=6).contains(level))
}

/// Reads one yes-or-no property of a text style.
type Flag = fn(&ParagraphStyling) -> bool;

/// Wraps text in tags for its formatting, which can be set on the run or on the paragraph.
fn styled(
    mut html: String,
    run: Option<&ParagraphStyling>,
    paragraph: Option<&ParagraphStyling>,
) -> String {
    let has = |get: Flag| run.is_some_and(get) || paragraph.is_some_and(get);
    let formats: [(Flag, &str); 6] = [
        (ParagraphStyling::bold, "strong"),
        (ParagraphStyling::italic, "em"),
        (ParagraphStyling::underline, "u"),
        (ParagraphStyling::strikethrough, "s"),
        (ParagraphStyling::superscript, "sup"),
        (ParagraphStyling::subscript, "sub"),
    ];
    for (get, tag) in formats {
        if has(get) {
            html = format!("<{tag}>{html}</{tag}>");
        }
    }
    if let Some(ColorRef::Manual { r, g, b }) = run.and_then(|style| style.highlight()) {
        html = format!(r##"<mark data-color="#{r:02x}{g:02x}{b:02x}">{html}</mark>"##);
    }
    html
}

/// Recognises the image formats that browsers can show, from their first bytes.
fn image_type(data: &[u8]) -> Option<&'static str> {
    match data {
        [0x89, b'P', b'N', b'G', ..] => Some("image/png"),
        [0xFF, 0xD8, 0xFF, ..] => Some("image/jpeg"),
        [b'G', b'I', b'F', b'8', ..] => Some("image/gif"),
        [b'B', b'M', ..] => Some("image/bmp"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => Some("image/webp"),
        _ => None,
    }
}

/// Escapes text for HTML, in content and in attributes.
fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

#[cfg(test)]
mod tests {
    use super::*;
    use parser::Parser;

    /// Renders the first page of a section.
    fn first_page(data: &[u8]) -> (String, Vec<String>) {
        let section = Parser::new()
            .parse_section_from_data(data, "a.one")
            .unwrap();
        render_page(&section.page_series()[0].pages()[0])
    }

    #[test]
    fn renders_ink_as_an_image() {
        let (html, _) = first_page(include_bytes!("../../tests/fixtures/ink.one"));
        assert!(html.contains("data:image/svg+xml;base64,"), "{html}");
    }

    #[test]
    fn keeps_formatting() {
        let (html, skipped) = first_page(include_bytes!("../../tests/fixtures/formatting.one"));
        for expected in [
            "<h1>ABCDEF</h1>",
            r#"<li data-type="taskItem" data-checked="true"><p>ABCDEFG</p></li>"#,
            "<strong>Lorem</strong> ipsum <em>dolor</em> sit <u>amet</u>",
            "<s>sadipscing</s> elitr, <sub>sed</sub> diam <sup>nonumy</sup>",
            r##"<mark data-color="#ffc000">invidunt</mark>"##,
            r#"<a href="https://example.com">magna</a>"#,
            "<ol><li><p>",
            "<table><tbody><tr><td>",
        ] {
            assert!(html.contains(expected), "missing {expected}");
        }
        assert!(skipped.is_empty(), "{skipped:?}");
    }

    #[test]
    fn reports_attachments() {
        let (html, skipped) = first_page(include_bytes!("../../tests/fixtures/desktop.one"));
        assert!(html.contains("not imported"), "{html}");
        assert!(skipped.iter().any(|s| s.contains("attached file")));
    }

    #[test]
    fn escapes_html() {
        assert_eq!(escape(r#"<a & "b">"#), "&lt;a &amp; &quot;b&quot;&gt;");
    }
}
