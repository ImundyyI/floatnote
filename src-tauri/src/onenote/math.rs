//! Converts OneNote equations to LaTeX.
//!
//! OneNote stores an equation as text with nested objects such as fractions. The vendored parser
//! writes each object as `START type;character;closing;columns; argument SEPARATOR argument END`.

use std::iter::Peekable;
use std::str::Chars;
use unicode_normalization::UnicodeNormalization;

/// Starts an object.
const START: char = '\u{FDD0}';
/// Separates an object's arguments.
const SEPARATOR: char = '\u{FDEE}';
/// Ends an object.
const END: char = '\u{FDEF}';

/// An object's properties, as written by the parser.
#[derive(Default)]
struct Object {
    /// The object type, from `OBJECTTYPE` in Win32 `tom.h`.
    kind: u32,
    /// The operator, accent or opening bracket.
    character: Option<char>,
    /// The closing bracket.
    closing: Option<char>,
    /// Columns in a matrix.
    columns: usize,
}

/// Converts a whole equation.
pub fn to_latex(source: &str) -> String {
    let mut chars = source.chars().peekable();
    let mut latex = String::new();
    // A stray end marker stops one pass, so go on until everything has been read.
    while chars.peek().is_some() {
        latex.push_str(&sequence(&mut chars, false));
        chars.next();
    }
    latex.trim().to_string()
}

/// Converts text and objects up to the end of the current argument, which is left unread.
fn sequence(chars: &mut Peekable<Chars>, aligned: bool) -> String {
    let mut latex = String::new();
    while let Some(&c) = chars.peek() {
        if c == SEPARATOR || c == END {
            break;
        }
        chars.next();
        if c == START {
            latex.push_str(&object(chars));
        } else if c == '&' && aligned {
            latex.push('&');
        } else {
            push_text(&mut latex, c);
        }
    }
    latex
}

/// Converts one object, whose start marker has just been read.
fn object(chars: &mut Peekable<Chars>) -> String {
    let mut field = || -> u32 {
        let digits: String = chars.by_ref().take_while(|c| *c != ';').collect();
        digits.parse().unwrap_or_default()
    };
    let object = Object {
        kind: field(),
        character: char::from_u32(field()).filter(|c| *c != '\0'),
        closing: char::from_u32(field()).filter(|c| *c != '\0'),
        columns: field() as usize,
    };
    let mut arguments = Vec::new();
    loop {
        // Only equation arrays use `&`, to line up their rows.
        arguments.push(sequence(chars, object.kind == 15).trim().to_string());
        if chars.next() != Some(SEPARATOR) {
            break;
        }
    }
    build(&object, &arguments)
}

/// Writes an object as LaTeX.
fn build(object: &Object, arguments: &[String]) -> String {
    let arg = |index: usize| arguments.get(index).map_or("", String::as_str);
    match object.kind {
        10 => format!("{}{{{}}}", accent(object.character), arg(0)),
        12 => format!("\\boxed{{{}}}", arg(0)),
        13 | 14 => brackets(object, &arguments.join(" \\mid ")),
        15 => format!(
            "\\begin{{aligned}}{}\\end{{aligned}}",
            arguments.join(" \\\\ ")
        ),
        16 | 26 => format!("\\frac{{{}}}{{{}}}", arg(0), arg(1)),
        17 => format!("{} {}", function(arg(0)), arg(1)),
        18 => format!("{{}}_{{{}}}^{{{}}}{}", arg(0), arg(1), base(arg(2))),
        19 if is_function(arg(0)) => format!("{}_{{{}}}", function(arg(0)), arg(1)),
        19 => format!("\\underset{{{}}}{{{}}}", arg(1), arg(0)),
        20 => {
            let rows: Vec<String> = arguments
                .chunks(object.columns.max(1))
                .map(|row| row.join(" & "))
                .collect();
            format!("\\begin{{matrix}}{}\\end{{matrix}}", rows.join(" \\\\ "))
        }
        21 => {
            let mut latex = operator(object.character).to_string();
            if !arg(0).is_empty() {
                latex.push_str(&format!("_{{{}}}", arg(0)));
            }
            if !arg(1).is_empty() {
                latex.push_str(&format!("^{{{}}}", arg(1)));
            }
            format!("{latex} {}", arg(2))
        }
        23 => format!("\\overline{{{}}}", arg(0)),
        25 if arg(0).is_empty() => format!("\\sqrt{{{}}}", arg(1)),
        25 => format!("\\sqrt[{}]{{{}}}", arg(0), arg(1)),
        27 => format!("\\genfrac{{}}{{}}{{0pt}}{{}}{{{}}}{{{}}}", arg(0), arg(1)),
        29 => format!("{}_{{{}}}", base(arg(0)), arg(1)),
        30 => format!("{}_{{{}}}^{{{}}}", base(arg(0)), arg(1), arg(2)),
        31 => format!("{}^{{{}}}", base(arg(0)), arg(1)),
        32 => format!("\\underline{{{}}}", arg(0)),
        33 => format!("\\overset{{{}}}{{{}}}", arg(1), arg(0)),
        // Layout helpers and unknown objects: keep what is inside.
        _ => arguments.join(" "),
    }
}

/// Groups the base of a script, so that the script applies to all of it.
fn base(latex: &str) -> String {
    if latex.chars().count() == 1 {
        latex.into()
    } else {
        format!("{{{latex}}}")
    }
}

/// Wraps an expression in brackets that grow with it.
fn brackets(object: &Object, inner: &str) -> String {
    let open = object.character.unwrap_or('(');
    let close = object.closing.unwrap_or(match open {
        '[' => ']',
        // A brace in front of several rows is a case distinction, which has no closing brace.
        '{' if inner.contains("\\begin{") => '\0',
        '{' => '}',
        '⟨' => '⟩',
        '⌊' => '⌋',
        '⌈' => '⌉',
        '|' | '‖' => open,
        _ => ')',
    });
    let escape = |c: char| match c {
        '\0' => ".".to_string(),
        '{' | '}' => format!("\\{c}"),
        '‖' => "\\|".to_string(),
        _ => c.to_string(),
    };
    format!("\\left{} {inner} \\right{}", escape(open), escape(close))
}

/// The LaTeX command for a large operator.
fn operator(character: Option<char>) -> &'static str {
    match character {
        Some('∑') => "\\sum",
        Some('∏') => "\\prod",
        Some('∐') => "\\coprod",
        Some('∬') => "\\iint",
        Some('∭') => "\\iiint",
        Some('∮') => "\\oint",
        Some('⋃') => "\\bigcup",
        Some('⋂') => "\\bigcap",
        Some('⋁') => "\\bigvee",
        Some('⋀') => "\\bigwedge",
        // OneNote leaves the character out for a plain integral.
        _ => "\\int",
    }
}

/// The LaTeX command for an accent, given as a combining character.
fn accent(character: Option<char>) -> &'static str {
    match character {
        Some('\u{0303}') => "\\tilde",
        Some('\u{0304}' | '\u{0305}') => "\\bar",
        Some('\u{0307}') => "\\dot",
        Some('\u{0308}') => "\\ddot",
        Some('\u{030C}') => "\\check",
        Some('\u{0306}') => "\\breve",
        Some('\u{20D7}') => "\\vec",
        _ => "\\hat",
    }
}

/// Whether LaTeX has a command for this function name.
fn is_function(name: &str) -> bool {
    const NAMES: &[&str] = &[
        "arccos", "arcsin", "arctan", "arg", "cos", "cosh", "cot", "coth", "csc", "deg", "det",
        "dim", "exp", "gcd", "inf", "ker", "lim", "liminf", "limsup", "ln", "log", "max", "min",
        "Pr", "sec", "sin", "sinh", "sup", "tan", "tanh",
    ];
    NAMES.contains(&name)
}

/// Writes a function name upright.
fn function(name: &str) -> String {
    if is_function(name) {
        format!("\\{name}")
    } else if name.contains('\\') {
        // Already LaTeX, such as `\log_{2}`.
        name.into()
    } else {
        format!("\\operatorname{{{name}}}")
    }
}

/// Appends a character of plain text, escaped.
fn push_text(latex: &mut String, c: char) {
    match c {
        '{' | '}' | '%' | '#' | '$' | '_' | '&' => {
            latex.push('\\');
            latex.push(c);
        }
        '\\' => latex.push_str("\\backslash "),
        // OneNote writes variables as styled letters like 𝑥. LaTeX does that styling itself.
        '\u{1D400}'..='\u{1D7FF}' | 'ℎ' => latex.extend(c.nfkc()),
        // Invisible operators, and markers that are not part of an object.
        '\u{2061}'..='\u{2064}' | '\u{200B}' | '\u{FFFC}' | '\u{FDD1}'..='\u{FDED}' => {}
        _ => latex.push(c),
    }
}

#[cfg(test)]
mod tests {
    use super::to_latex;

    /// Writes an object the way the parser does.
    fn object(header: &str, arguments: &[&str]) -> String {
        format!("\u{FDD0}{header};{}\u{FDEF}", arguments.join("\u{FDEE}"))
    }

    #[test]
    fn converts_objects() {
        let cases = [
            (object("16;0;0;0", &["1", "𝑥"]), r"\frac{1}{x}"),
            (object("31;0;0;0", &["𝑥", "2"]), "x^{2}"),
            (object("30;0;0;0", &["ab", "1", "2"]), "{ab}_{1}^{2}"),
            (object("25;0;0;0", &["", "2"]), r"\sqrt{2}"),
            (object("25;0;0;0", &["3", "2"]), r"\sqrt[3]{2}"),
            (
                object("21;8721;0;0", &["i=0", "n", "i"]),
                r"\sum_{i=0}^{n} i",
            ),
            (object("21;0;0;0", &["", "", "f"]), r"\int f"),
            (object("13;0;0;0", &["x"]), r"\left( x \right)"),
            (object("13;123;0;0", &["x"]), r"\left\{ x \right\}"),
            (object("17;0;0;0", &["sin", "x"]), r"\sin x"),
            (object("17;0;0;0", &["foo", "x"]), r"\operatorname{foo} x"),
            (object("19;0;0;0", &["lim", "n→∞"]), r"\lim_{n→∞}"),
            (
                object("20;0;0;2", &["1", "2", "3", "4"]),
                r"\begin{matrix}1 & 2 \\ 3 & 4\end{matrix}",
            ),
        ];
        for (source, expected) in cases {
            assert_eq!(to_latex(&source), expected);
        }
    }

    #[test]
    fn converts_nested_objects() {
        let square = object("31;0;0;0", &["𝑎", "2"]);
        let source = format!("𝑦={}+1", object("16;0;0;0", &[&square, "b"]));
        assert_eq!(to_latex(&source), r"y=\frac{a^{2}}{b}+1");
    }

    #[test]
    fn escapes_text_and_survives_stray_markers() {
        assert_eq!(to_latex("50% {a}"), r"50\% \{a\}");
        assert_eq!(to_latex("a\u{FDEF}b"), "ab");
        assert_eq!(to_latex("\u{FDD0}16;0;0;0;1"), r"\frac{1}{}");
    }
}
