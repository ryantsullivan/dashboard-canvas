//! From a widget of a draft to its sentence. The draft has the question for the metrics engine, and the files hold the
//! line that people read and change.

use canvas_model::canvas_metrics::{Expr, FieldName, Op, read_formula};
use dash_draft::{Question, Widget};
use dash_sentence::{CHARTS, Sentence};
use serde_json::{Value, json};

/// The sentence of a widget with data of a filter or of a slider. The error says what no sentence can say.
pub fn sentence(widget: &Widget) -> Result<Sentence, String> {
    let json = match (&widget.question, &widget.field) {
        (Some(question), _) => json!({ "show": show(widget, question) }),
        _ if widget.input.is_some() => json!({ "set": { "input": widget.input, "as": "slider" } }),
        (None, Some(field)) => json!({ "filter": { "by": { "field": field }, "as": "menu" } }),
        _ => return Err("There is nothing to show.".into()),
    };
    serde_json::from_value(json)
        .map_err(|err| format!("It cannot be written as a sentence: {err}."))
}

fn show(widget: &Widget, question: &Question) -> Value {
    let role = |metric: &str| {
        widget.fields.iter().find_map(|(role, of)| {
            let has =
                of == metric || of.as_array().is_some_and(|all| all.iter().any(|m| m == metric));
            has.then_some(role.as_str())
        })
    };
    let order = |name: &str| question.order.iter().find(|order| order.by == name);
    let metrics = question.metrics.iter().map(|metric| {
        let name = dash_draft::metric_name(metric);
        let mut out = json!({ "metric": name });
        if let Some(is) = metric.get("is") {
            out["is"] = is.clone();
        }
        if let Some(order) = order(name) {
            out["order"] = if order.down { "largest_first" } else { "smallest_first" }.into();
        }
        if role(name) == Some("change") {
            out["change"] = true.into();
        }
        out
    });
    let by = question.by.iter().map(|group| {
        let field = dash_draft::group_field(group);
        let mut out = json!({ "field": field });
        if let Some(each) = group.get("each") {
            out["each"] = each.clone();
        }
        // A histogram has ranges by itself.
        let own = widget.shown == Some("histogram");
        if let Some(ranges) = group.get("ranges").filter(|ranges| !own || *ranges != "auto") {
            out["ranges"] = ranges.clone();
        }
        if order(field).is_some_and(|order| order.down) {
            out["last_first"] = true.into();
        }
        if let Some(top) = question.top.as_ref().filter(|top| top.field == field) {
            out["top"] =
                json!({ "count": top.count, "by": top.by, "lowest": top.lowest, "rest": top.rest });
        }
        out
    });
    let mut filters = Vec::new();
    for condition in &question.filters {
        match condition {
            Value::String(text) => match read_formula(text) {
                Ok(expr) => conditions(&expr, &mut filters),
                Err(_) => filters.push(json!({ "formula": text })),
            },
            picked => filters.push(picked.clone()),
        }
    }
    let mut out = json!({
        "metrics": metrics.collect::<Vec<_>>(),
        "by": by.collect::<Vec<_>>(),
        "where": filters,
        "total": question.total && !question.by.is_empty(),
    });
    if let Some(chart) = CHARTS.iter().find(|chart| Some(chart.id) == widget.shown) {
        out["chart"] = chart.name.into();
    }
    out
}

/// A condition in the words of a sentence, where it has some. All of them have to hold.
fn conditions(expr: &Expr, out: &mut Vec<Value>) {
    if let Expr::Two(Op::And, a, b) = expr {
        conditions(a, out);
        conditions(b, out);
        return;
    }
    out.push(plain(expr).unwrap_or_else(|| json!({ "formula": expr.to_string() })));
}

fn plain(expr: &Expr) -> Option<Value> {
    let test = |field: &FieldName, name: &str, value: Value| {
        let mut out = json!({ "field": field.to_string() });
        out[name] = value;
        Some(out)
    };
    let is_field = |expr: &Expr| match expr {
        Expr::Field(field) => Some(field.clone()),
        _ => None,
    };
    match expr {
        // The same tests, about a metric in the place of a field.
        Expr::By(inner, field) => {
            let mut metric = None;
            let own = FieldName { table: "Metric".into(), field: "Metric".into() };
            let mut inner = (**inner).clone();
            let at = match &mut inner {
                Expr::Two(_, a, _) | Expr::In(a, _) | Expr::Between(a, ..) | Expr::IsBlank(a) => a,
                _ => return None,
            };
            if let Expr::Name(name) = &**at {
                metric = Some(name.clone());
                **at = Expr::Field(own);
            }
            let mut out = plain(&inner)?;
            out["with"] = metric?.into();
            out["field"] = field.to_string().into();
            Some(out)
        }
        Expr::Two(op, a, b) => {
            let (field, value) = (is_field(a)?, value(b)?);
            match op {
                Op::Eq => test(&field, "is", json!([value])),
                Op::Ne => test(&field, "not", json!([value])),
                Op::Lt => test(&field, "under", value),
                Op::Le => test(&field, "at_most", value),
                Op::Gt => test(&field, "over", value),
                Op::Ge => test(&field, "at_least", value),
                _ => None,
            }
        }
        Expr::In(a, all) => {
            let all = all.iter().map(value).collect::<Option<Vec<_>>>()?;
            test(&is_field(a)?, "is", all.into())
        }
        Expr::Between(a, from, to) => {
            test(&is_field(a)?, "between", json!([value(from)?, value(to)?]))
        }
        Expr::IsBlank(a) => test(&is_field(a)?, "is", json!([null])),
        Expr::Contains(a, words) => test(&is_field(a)?, "contains", text(words)?),
        Expr::StartsWith(a, words) => test(&is_field(a)?, "starts_with", text(words)?),
        Expr::Not(inner) => match &**inner {
            Expr::IsBlank(a) => test(&is_field(a)?, "not", json!([null])),
            Expr::In(a, all) => {
                let all = all.iter().map(value).collect::<Option<Vec<_>>>()?;
                test(&is_field(a)?, "not", all.into())
            }
            _ => None,
        },
        _ => None,
    }
}

fn text(expr: &Expr) -> Option<Value> {
    match expr {
        Expr::Text(text) => Some(text.as_str().into()),
        _ => None,
    }
}

fn value(expr: &Expr) -> Option<Value> {
    Some(match expr {
        Expr::Number(n) => serde_json::from_str(&n.to_string()).ok()?,
        Expr::Minus(inner) => match value(inner)? {
            Value::Number(n) => serde_json::from_str(&format!("-{n}")).ok()?,
            _ => return None,
        },
        // A text that looks like a date would be taken for one.
        Expr::Text(text) => json!({ "text": text }),
        Expr::Bool(yes) => (*yes).into(),
        Expr::Date(day) => canvas_model::canvas_metrics::write_day(*day).into(),
        Expr::Month(day) => canvas_model::canvas_metrics::write_day(*day)[..7].into(),
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_condition_about_each_customer_is_said_with_its_metric() {
        let said = |text: &str| {
            let mut out = Vec::new();
            conditions(&read_formula(text).unwrap(), &mut out);
            out
        };
        let field = "Orders[Customer]";
        assert_eq!(
            said("orders > 1 BY Orders[Customer]"),
            [json!({ "field": field, "with": "orders", "over": 1 })]
        );
        assert_eq!(
            said("orders BETWEEN 2 AND 5 BY Orders[Customer]"),
            [json!({ "field": field, "with": "orders", "between": [2, 5] })]
        );
        // What has no words stays a formula.
        let other = "orders > refunds BY Orders[Customer]";
        assert_eq!(said(other), [json!({ "formula": other })]);
    }
}
