//! Turns OneNote handwriting and drawings into SVG images.

use base64::{prelude::BASE64_STANDARD, Engine};
use parser::contents::{EmbeddedObject, Ink, InkBoundingBox, InkStroke};
use std::fmt::Write;

/// Ink units per CSS pixel. Ink is measured in hundredths of a millimetre.
const UNITS_PER_PIXEL: f32 = 2540.0 / 96.0;
/// CSS pixels per half inch, the unit OneNote uses for positions on the page.
const PIXELS_PER_HALF_INCH: f32 = 48.0;
/// Space around the drawing, so that thick strokes are not cut off.
const MARGIN: f32 = 4.0;

/// A drawing made up of strokes in pixel coordinates.
#[derive(Default)]
pub struct Drawing {
    /// The SVG paths so far.
    paths: String,
    /// Left, top, right and bottom edges, once there is a stroke.
    bounds: Option<[f32; 4]>,
}

impl Drawing {
    /// Adds ink that is positioned on the page.
    pub fn add_page_ink(&mut self, ink: &Ink) {
        let offset = |value: Option<f32>| value.unwrap_or_default() * PIXELS_PER_HALF_INCH;
        self.add(
            ink,
            offset(ink.offset_horizontal()),
            offset(ink.offset_vertical()),
        );
    }

    /// Adds handwriting that is part of a line of text, where words follow one another.
    pub fn add_inline(&mut self, objects: &[EmbeddedObject]) {
        let (mut x, mut y, mut line_height) = (0.0, 0.0, 0.0_f32);
        for object in objects {
            match object {
                EmbeddedObject::Ink(container) => {
                    let ink = container.ink();
                    // A container's own box is in half inches, the ink's in ink units.
                    let bounds = ink.bounding_box().or_else(|| {
                        container
                            .bounding_box()
                            .map(|b| b.scale(PIXELS_PER_HALF_INCH * UNITS_PER_PIXEL))
                    });
                    let pixels = |get: fn(&InkBoundingBox) -> f32| {
                        bounds.as_ref().map(get).unwrap_or_default() / UNITS_PER_PIXEL
                    };
                    let (left, top) = (pixels(InkBoundingBox::x), pixels(InkBoundingBox::y));
                    self.add(ink, x - left, y - top);
                    x += pixels(InkBoundingBox::width);
                    line_height = line_height.max(pixels(InkBoundingBox::height));
                }
                EmbeddedObject::InkSpace(space) => x += space.width() * PIXELS_PER_HALF_INCH,
                EmbeddedObject::InkLineBreak => {
                    x = 0.0;
                    y += line_height;
                    line_height = 0.0;
                }
            }
        }
    }

    /// Adds ink and everything grouped inside it, moved by an offset in pixels.
    fn add(&mut self, ink: &Ink, x: f32, y: f32) {
        for child in ink.child_groups() {
            self.add(child, x, y);
        }
        for stroke in ink.ink_strokes() {
            self.add_stroke(stroke, x, y);
        }
    }

    /// Adds one stroke, moved by an offset in pixels.
    fn add_stroke(&mut self, stroke: &InkStroke, x: f32, y: f32) {
        let Some(start) = stroke.path().first() else {
            return;
        };
        let mut position = [
            start.x() / UNITS_PER_PIXEL + x,
            start.y() / UNITS_PER_PIXEL + y,
        ];
        let mut path = format!("M{:.1} {:.1}l", position[0], position[1]);
        self.extend_bounds(position);
        // After the first point, OneNote stores the distance from the one before.
        for point in &stroke.path()[1..] {
            let step = [point.x() / UNITS_PER_PIXEL, point.y() / UNITS_PER_PIXEL];
            position = [position[0] + step[0], position[1] + step[1]];
            let _ = write!(path, "{:.1} {:.1} ", step[0], step[1]);
            self.extend_bounds(position);
        }
        if stroke.path().len() == 1 {
            // A zero-length line with round ends draws a dot.
            path.push_str("0 0");
        }
        let opacity = f32::from(255 - stroke.transparency().unwrap_or_default()) / 255.0;
        let width = (stroke.width() / UNITS_PER_PIXEL).max(1.0);
        let _ = write!(
            self.paths,
            r#"<path d="{}" stroke="{}" stroke-width="{width:.1}" opacity="{opacity:.2}"/>"#,
            path.trim_end(),
            color(stroke.color()),
        );
    }

    /// Grows the drawing's edges to include a point.
    fn extend_bounds(&mut self, [x, y]: [f32; 2]) {
        let [left, top, right, bottom] = self.bounds.unwrap_or([x, y, x, y]);
        self.bounds = Some([left.min(x), top.min(y), right.max(x), bottom.max(y)]);
    }

    /// Finishes the drawing as an image tag, or nothing when it has no strokes.
    pub fn into_html(self) -> Option<String> {
        let [left, top, right, bottom] = self.bounds?;
        let (width, height) = (right - left + 2.0 * MARGIN, bottom - top + 2.0 * MARGIN);
        let svg = format!(
            concat!(
                r#"<svg xmlns="http://www.w3.org/2000/svg" width="{:.0}" height="{:.0}" "#,
                r#"viewBox="{:.1} {:.1} {:.1} {:.1}" fill="none" stroke-linecap="round" "#,
                r#"stroke-linejoin="round">{}</svg>"#
            ),
            width,
            height,
            left - MARGIN,
            top - MARGIN,
            width,
            height,
            self.paths
        );
        Some(format!(
            r#"<img alt="Drawing" src="data:image/svg+xml;base64,{}">"#,
            BASE64_STANDARD.encode(svg)
        ))
    }
}

/// Converts a stroke colour, stored as 0xBBGGRR.
fn color(value: Option<u32>) -> String {
    let [r, g, b, _] = value.unwrap_or_default().to_le_bytes();
    // Black ink would disappear on the dark theme, so draw it in the theme's text colour.
    if r < 70 && g < 70 && b < 70 {
        return "#c0caf5".into();
    }
    format!("#{r:02x}{g:02x}{b:02x}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_colours_except_near_black() {
        assert_eq!(color(Some(0x0000FF)), "#ff0000");
        assert_eq!(color(Some(0)), "#c0caf5");
        assert_eq!(color(None), "#c0caf5");
    }

    #[test]
    fn an_empty_drawing_has_no_image() {
        assert_eq!(Drawing::default().into_html(), None);
    }
}
