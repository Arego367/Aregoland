//! Card 14, Kochen (`Doku/14 Cooking Module.md`), in the core (N2, 3642aa).
//! One view model with one part per area:
//!
//! * `recipes` — the cookbook `aregoland_recipes` ([`records`], card 5 5.61);
//! * `mealPlan` — the meal plan `aregoland_meal_plan` ([`records`]);
//! * `settings` — Settings › Kochen `aregoland_cooking_settings` ([`settings`]);
//! * `suggestions` — shared meals on the receiver's side
//!   `aregoland_meal_suggestions` ([`suggestions`]);
//! * `blocks` — the meals as time blocks in Alltag ([`blocks`]);
//! * `text` — what Kochen reads out of plain text: the allergens of an
//!   ingredient name, an ingredient line's amount and name, a recipe from a
//!   photo's text ([`text`], 4460g);
//! * `rules` — the rules behind the list, the recipe page and the saved
//!   filters: servings, filter, search, order, meal sections, amounts scaled
//!   and split, shops, kcal, a day shifted ([`rules`], 4460h);
//! * `import` — a recipe from a page's schema.org data and from a
//!   Wikibooks-Kochbuch page, the search's hits ([`import`], 4460i).
//!
//! Across the border an action, a question and an answer name their part:
//! `{"recipes": {"op": "add", …}}`, `{"mealPlan": {"q": "day", "day": "…"}}`.
//! Values the web hands over cross as JSON TEXT (member order and lone
//! surrogates are part of what is stored); a caller's object crosses as its
//! own members `entries: [[name, text | null]]` (`null` = `undefined`).
//! Where today's JavaScript threw a `TypeError`, the core refuses with
//! [`jsx::TYPE_ERROR`] and the adapter throws the `TypeError`.
//!
//! Not in the core yet (card 14's rest): labels and navigation; the Wochenplan
//! helper and the pantry are card 5's.

use serde::de::Error as _;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

use crate::jsv::jv::Jv;
use crate::viewmodel::{Card, Context, CoreError, ViewModel};

pub mod blocks;
pub mod jsx;
pub mod letters;
pub mod records;
pub mod settings;
pub mod suggestions;
pub mod import;
pub mod rules;
pub mod text;

use records::{Book, RecordAction, RecordQuery};

/// Card 14 holds nothing in memory: every call reads the store anew (the
/// own-devices distributor writes the same keys).
#[derive(Debug, Default)]
pub struct Cooking;

/// What the screens of Kochen show, as JSON text each (the order of members
/// is the stored one). `settings` and `openSuggestions` are `null` where the
/// web code would throw on the stored data.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CookingRead {
    pub recipes: String,
    pub meal_plan: String,
    pub settings: Option<String>,
    pub open_suggestions: Option<String>,
}

/// `{"<part>": {…}}` — read by hand (below).
#[derive(Debug, Clone)]
pub enum CookingAction {
    Recipes(RecordAction),
    MealPlan(RecordAction),
    Settings(settings::SettingsAction),
    Suggestions(suggestions::SuggestionsAction),
}

#[derive(Debug, Clone)]
pub enum CookingQuery {
    Recipes(RecordQuery),
    MealPlan(RecordQuery),
    Settings(settings::SettingsQuery),
    Suggestions(suggestions::SuggestionsQuery),
    Blocks(blocks::BlocksQuery),
    Text(text::TextQuery),
    Rules(rules::RulesQuery),
    Import(import::ImportQuery),
}

impl ViewModel for Cooking {
    const CARD: Card = Card::Cooking;
    type Read = CookingRead;
    type Action = CookingAction;
    type Query = CookingQuery;
    type Done = Value;

    fn read(&self, cx: &Context) -> Result<CookingRead, CoreError> {
        Ok(CookingRead {
            recipes: Jv::Arr(records::load(cx, Book::Recipes)).text(),
            meal_plan: Jv::Arr(records::load(cx, Book::MealPlan)).text(),
            settings: settings::load(cx).ok().map(|v| v.text()),
            open_suggestions: suggestions::open(cx).ok().map(|v| Jv::Arr(v).text()),
        })
    }

    fn query(&self, cx: &Context, q: CookingQuery) -> Result<Value, CoreError> {
        match q {
            CookingQuery::Recipes(q) => records::query(cx, Book::Recipes, q),
            CookingQuery::MealPlan(q) => records::query(cx, Book::MealPlan, q),
            CookingQuery::Settings(q) => settings::query(cx, q),
            CookingQuery::Suggestions(q) => suggestions::query(cx, q),
            CookingQuery::Blocks(q) => blocks::query(q),
            CookingQuery::Text(q) => text::query(q),
            CookingQuery::Rules(q) => rules::query(q),
            CookingQuery::Import(q) => import::query(q),
        }
    }

    fn act(&mut self, cx: &Context, action: CookingAction) -> Result<Value, CoreError> {
        let done = match action {
            CookingAction::Recipes(a) => records::act(cx, Book::Recipes, a)?,
            CookingAction::MealPlan(a) => records::act(cx, Book::MealPlan, a)?,
            CookingAction::Settings(a) => settings::act(cx, a)?,
            CookingAction::Suggestions(a) => suggestions::act(cx, a)?,
        };
        cx.changes.changed(Card::Cooking);
        Ok(done)
    }
}

// ── Reading the wire by hand ────────────────────────────────────────────────
//
// The shape serde's `tag`/`rename_all = "camelCase"`/`deny_unknown_fields`
// would take; read by hand because serde's internally tagged enums cost
// ~100 kB of WebAssembly per part (see `jsv/wire.rs`).

/// One object's members, read once each; [`Members::done`] refuses the rest.
struct Members {
    what: &'static str,
    m: serde_json::Map<String, Value>,
}

impl Members {
    fn tagged(v: Value, tag: &str, what: &'static str) -> Result<(String, Members), String> {
        let Value::Object(mut m) = v else { return Err(format!("{what}: expected an object")) };
        match m.remove(tag) {
            Some(Value::String(t)) => Ok((t, Members { what, m })),
            _ => Err(format!("{what}: missing field `{tag}`")),
        }
    }

    fn string(&mut self, k: &str) -> Result<String, String> {
        match self.m.remove(k) {
            Some(Value::String(t)) => Ok(t),
            _ => Err(format!("{}: `{k}` is no string", self.what)),
        }
    }

    fn opt_string(&mut self, k: &str) -> Result<Option<String>, String> {
        match self.m.remove(k) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(t)) => Ok(Some(t)),
            Some(_) => Err(format!("{}: `{k}` is no string", self.what)),
        }
    }

    fn list(&mut self, k: &str) -> Result<Vec<Value>, String> {
        match self.m.remove(k) {
            Some(Value::Array(a)) => Ok(a),
            _ => Err(format!("{}: `{k}` is no list", self.what)),
        }
    }

    fn opt_value(&mut self, k: &str) -> Option<Value> {
        self.m.remove(k)
    }

    fn done(self) -> Result<(), String> {
        match self.m.keys().next() {
            None => Ok(()),
            Some(k) => Err(format!("{}: unknown field `{k}`", self.what)),
        }
    }
}

/// An optional JSON value that the web sends as text: absent or `null`.
fn opt_text(m: &mut Members, k: &str) -> Result<Option<String>, String> {
    m.opt_string(k)
}

/// An optional JSON text the web sends (absent = `undefined`), parsed.
fn opt_jv(m: &mut Members, k: &str) -> Result<Option<Jv>, String> {
    match m.opt_string(k)? {
        None => Ok(None),
        Some(t) => Jv::parse(&t).map(Some).ok_or_else(|| format!("`{k}` is no JSON text")),
    }
}

/// `entries: [[name, text | null], …]` — a caller's object as `Object.keys`
/// sees it.
fn entries(m: &mut Members) -> Result<Vec<(String, Option<Jv>)>, String> {
    let mut out = Vec::new();
    for e in m.list("entries")? {
        let Value::Array(pair) = e else { return Err("an entry is no pair".into()) };
        let [Value::String(k), v] = <[Value; 2]>::try_from(pair).map_err(|_| "an entry is no pair".to_string())? else {
            return Err("an entry's name is no string".into());
        };
        let v = match v {
            Value::Null => None,
            Value::String(t) => Some(Jv::parse(&t).ok_or("an entry's value is no JSON text")?),
            _ => return Err("an entry's value is no text".into()),
        };
        out.push((k, v));
    }
    Ok(out)
}



/// `{"<part>": body}`: the one member's name and its body.
fn part_of(v: Value, what: &str) -> Result<(String, Value), String> {
    let Value::Object(m) = v else { return Err(format!("{what}: expected an object")) };
    let mut it = m.into_iter();
    match (it.next(), it.next()) {
        (Some(one), None) => Ok(one),
        _ => Err(format!("{what}: expected one part")),
    }
}

fn read_action(v: Value) -> Result<CookingAction, String> {
    let (part, body) = part_of(v, "cooking action")?;
    Ok(match part.as_str() {
        "recipes" => CookingAction::Recipes(read_record_action(body)?),
        "mealPlan" => CookingAction::MealPlan(read_record_action(body)?),
        "settings" => CookingAction::Settings(read_settings_action(body)?),
        "suggestions" => CookingAction::Suggestions(read_suggestions_action(body)?),
        other => return Err(format!("cooking action: unknown variant `{other}`")),
    })
}

fn read_query(v: Value) -> Result<CookingQuery, String> {
    let (part, body) = part_of(v, "cooking query")?;
    Ok(match part.as_str() {
        "recipes" => CookingQuery::Recipes(read_recipes_query(body)?),
        "mealPlan" => CookingQuery::MealPlan(read_meal_plan_query(body)?),
        "settings" => CookingQuery::Settings(read_settings_query(body)?),
        "suggestions" => CookingQuery::Suggestions(read_suggestions_query(body)?),
        "blocks" => CookingQuery::Blocks(read_blocks_query(body)?),
        "text" => CookingQuery::Text(read_text_query(body)?),
        "rules" => CookingQuery::Rules(read_rules_query(body)?),
        "import" => CookingQuery::Import(read_import_query(body)?),
        other => return Err(format!("cooking query: unknown variant `{other}`")),
    })
}

impl<'de> Deserialize<'de> for CookingAction {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        read_action(Value::deserialize(d)?).map_err(D::Error::custom)
    }
}

impl<'de> Deserialize<'de> for CookingQuery {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        read_query(Value::deserialize(d)?).map_err(D::Error::custom)
    }
}

fn read_record_action(v: Value) -> Result<RecordAction, String> {
    let (op, mut m) = Members::tagged(v, "op", "cooking record action")?;
    let a = match op.as_str() {
        "save" => RecordAction::Save { list: m.string("list")? },
        "add" => RecordAction::Add { entries: entries(&mut m)?, id: m.string("id")? },
        "update" => RecordAction::Update { id: opt_jv(&mut m, "id")?, entries: entries(&mut m)? },
        "take" => RecordAction::Take { record: m.string("record")? },
        "remove" => RecordAction::Remove { id: opt_jv(&mut m, "id")? },
        other => return Err(format!("cooking record action: unknown variant `{other}`")),
    };
    m.done()?;
    Ok(a)
}

fn read_recipes_query(v: Value) -> Result<RecordQuery, String> {
    let (q, mut m) = Members::tagged(v, "q", "recipes query")?;
    let a = match q.as_str() {
        "list" => RecordQuery::List,
        "names" => RecordQuery::Names,
        "ingredients" => RecordQuery::Ingredients,
        "get" => RecordQuery::Get { id: opt_jv(&mut m, "id")? },
        "byName" => RecordQuery::ByName { recipes: opt_jv(&mut m, "recipes")?, name: opt_jv(&mut m, "name")? },
        other => return Err(format!("recipes query: unknown variant `{other}`")),
    };
    m.done()?;
    Ok(a)
}

fn read_meal_plan_query(v: Value) -> Result<RecordQuery, String> {
    let (q, mut m) = Members::tagged(v, "q", "meal plan query")?;
    let a = match q.as_str() {
        "list" => RecordQuery::List,
        "day" => RecordQuery::Day { day: opt_jv(&mut m, "day")? },
        "displayIndex" => RecordQuery::DisplayIndex { meal: opt_jv(&mut m, "meal")?, recipes: opt_jv(&mut m, "recipes")? },
        other => return Err(format!("meal plan query: unknown variant `{other}`")),
    };
    m.done()?;
    Ok(a)
}

fn read_settings_action(v: Value) -> Result<settings::SettingsAction, String> {
    let (op, mut m) = Members::tagged(v, "op", "cooking settings action")?;
    let a = match op.as_str() {
        "save" => settings::SettingsAction::Save { value: opt_text(&mut m, "value")? },
        other => return Err(format!("cooking settings action: unknown variant `{other}`")),
    };
    m.done()?;
    Ok(a)
}

fn read_settings_query(v: Value) -> Result<settings::SettingsQuery, String> {
    let (q, mut m) = Members::tagged(v, "q", "cooking settings query")?;
    let a = match q.as_str() {
        "load" => settings::SettingsQuery::Load,
        "defaults" => settings::SettingsQuery::Defaults { recipes: opt_text(&mut m, "recipes")? },
        "normalize" => settings::SettingsQuery::Normalize { raw: opt_text(&mut m, "raw")?, recipes: opt_text(&mut m, "recipes")? },
        "emptyFilter" => settings::SettingsQuery::EmptyFilter { id: opt_text(&mut m, "id")? },
        other => return Err(format!("cooking settings query: unknown variant `{other}`")),
    };
    m.done()?;
    Ok(a)
}

fn read_suggestions_action(v: Value) -> Result<suggestions::SuggestionsAction, String> {
    let (op, mut m) = Members::tagged(v, "op", "meal suggestions action")?;
    let a = match op.as_str() {
        "received" | "synced" => {
            let answers = read_answers(&mut m)?;
            suggestions::SuggestionsAction::Merge {
                received: op == "received",
                incoming: opt_text(&mut m, "incoming")?,
                sender: if op == "received" { opt_text(&mut m, "sender")? } else { None },
                answers,
            }
        }
        "decide" => suggestions::SuggestionsAction::Decide { id: opt_text(&mut m, "id")?, decision: opt_text(&mut m, "decision")? },
        other => return Err(format!("meal suggestions action: unknown variant `{other}`")),
    };
    m.done()?;
    Ok(a)
}

/// The web's answers to what the core asked (`{need}`): a rule's yes/no, or
/// what `Date.parse` made of a stamp (`null` = NaN).
fn read_answers(m: &mut Members) -> Result<Vec<(String, Value)>, String> {
    let mut answers = Vec::new();
    if let Some(Value::Object(o)) = m.opt_value("answers") {
        for (k, v) in o {
            if !matches!(v, Value::Bool(_) | Value::Number(_) | Value::Null) {
                return Err("an answer is no boolean, number or null".into());
            }
            answers.push((k, v));
        }
    }
    Ok(answers)
}

fn read_suggestions_query(v: Value) -> Result<suggestions::SuggestionsQuery, String> {
    use suggestions::SuggestionsQuery as Q;
    let (q, mut m) = Members::tagged(v, "q", "meal suggestions query")?;
    let a = match q.as_str() {
        "list" => Q::List,
        "get" => Q::Get { id: opt_text(&mut m, "id")? },
        "open" => Q::Open,
        "clean" => Q::Clean { meals: opt_text(&mut m, "meals")? },
        "build" => Q::Build { meals: opt_text(&mut m, "meals")?, id: m.string("id")?, device_id: opt_text(&mut m, "deviceId")?, name: opt_text(&mut m, "name")? },
        "plan" => Q::Plan { current: opt_text(&mut m, "current")?, suggestion: opt_text(&mut m, "suggestion")? },
        "recipients" => Q::Recipients { ids: opt_text(&mut m, "ids")?, own: opt_text(&mut m, "own")?, of: opt_text(&mut m, "of")? },
        "senderKnown" => {
            let (sender, contacts, chats) = (opt_text(&mut m, "sender")?, opt_text(&mut m, "contacts")?, opt_text(&mut m, "chats")?);
            Q::SenderKnown { sender, contacts, chats, answers: read_answers(&mut m)? }
        }
        "pendingRest" => Q::PendingRest { items: opt_text(&mut m, "items")?, id: opt_text(&mut m, "id")? },
        "anchor" => Q::Anchor { suggestion: opt_text(&mut m, "suggestion")? },
        other => return Err(format!("meal suggestions query: unknown variant `{other}`")),
    };
    m.done()?;
    Ok(a)
}

fn read_text_query(v: Value) -> Result<text::TextQuery, String> {
    let (q, mut m) = Members::tagged(v, "q", "cooking text query")?;
    let a = match q.as_str() {
        "allergens" => text::TextQuery::Allergens { name: opt_text(&mut m, "name")? },
        "allergensAll" => text::TextQuery::AllergensAll { names: opt_text(&mut m, "names")? },
        "split" => text::TextQuery::Split { line: opt_text(&mut m, "line")? },
        "photo" => {
            let ids = match m.opt_value("ids") {
                None | Some(Value::Null) => Vec::new(),
                Some(Value::Array(a)) => a.into_iter().map(|v| match v {
                    Value::String(t) => Ok(t),
                    _ => Err("an id is no text".to_string()),
                }).collect::<Result<_, _>>()?,
                Some(_) => return Err("`ids` is no list".into()),
            };
            text::TextQuery::Photo { result: opt_text(&mut m, "result")?, ids }
        }
        other => return Err(format!("cooking text query: unknown variant `{other}`")),
    };
    m.done()?;
    Ok(a)
}

fn read_ids(m: &mut Members) -> Result<Vec<String>, String> {
    match m.opt_value("ids") {
        None | Some(Value::Null) => Ok(Vec::new()),
        Some(Value::Array(a)) => a
            .into_iter()
            .map(|v| match v {
                Value::String(t) => Ok(t),
                _ => Err("an id is no text".to_string()),
            })
            .collect(),
        Some(_) => Err("`ids` is no list".into()),
    }
}

fn read_import_query(v: Value) -> Result<import::ImportQuery, String> {
    use import::ImportQuery as Q;
    let (q, mut m) = Members::tagged(v, "q", "cooking import query")?;
    let a = match q.as_str() {
        "html" => {
            let (html, url, hostname) = (opt_text(&mut m, "html")?, opt_text(&mut m, "url")?, opt_text(&mut m, "hostname")?);
            Q::Html { html, url, hostname, ids: read_ids(&mut m)? }
        }
        "wikitext" => {
            let (title, wikitext) = (opt_text(&mut m, "title")?, opt_text(&mut m, "wikitext")?);
            Q::Wikitext { title, wikitext, ids: read_ids(&mut m)? }
        }
        "plain" => Q::Plain { text: opt_text(&mut m, "text")? },
        "url" => Q::Url { title: opt_text(&mut m, "title")? },
        "searchWord" => Q::SearchWord { query: opt_text(&mut m, "query")? },
        "hits" => Q::Hits { search: opt_text(&mut m, "search")? },
        other => return Err(format!("cooking import query: unknown variant `{other}`")),
    };
    m.done()?;
    Ok(a)
}

fn read_rules_query(v: Value) -> Result<rules::RulesQuery, String> {
    use rules::RulesQuery as Q;
    let (q, mut m) = Members::tagged(v, "q", "cooking rules query")?;
    let mut t = |k: &str| opt_text(&mut m, k);
    let a = match q.as_str() {
        "servings" => Q::Servings { recipe: t("recipe")? },
        "mine" => Q::Mine { recipe: t("recipe")?, mine: t("mine")? },
        "fits" => Q::Fits { recipe: t("recipe")?, filter: t("filter")?, mine: t("mine")? },
        "count" => Q::Count { recipes: t("recipes")?, filter: t("filter")?, mine: t("mine")? },
        "matches" => Q::Matches { recipe: t("recipe")?, query: t("query")? },
        "visible" => {
            let (recipes, filter, settings, query) = (t("recipes")?, t("filter")?, t("settings")?, t("query")?);
            let ranks = match m.opt_value("ranks") {
                Some(Value::Array(a)) => a.into_iter().map(|v| v.as_f64().ok_or("a rank is no number")).collect::<Result<_, _>>()?,
                _ => return Err("`ranks` is no list".into()),
            };
            Q::Visible { recipes, filter, settings, query, ranks }
        }
        "sections" => Q::Sections { list: t("list")?, meals: t("meals")? },
        "scale" => {
            let amount = t("amount")?;
            Q::Scale { amount, factor: m.string("factor")? }
        }
        "split" => Q::Split { amount: t("amount")? },
        "join" => Q::Join { number: t("number")?, unit: t("unit")? },
        "shops" => Q::Shops { ingredients: t("ingredients")?, shops: t("shops")? },
        "kcal" => Q::Kcal { recipe: t("recipe")? },
        "addDays" => Q::AddDays { iso: t("iso")?, days: t("days")? },
        "effect" => Q::Effect { recipes: t("recipes")?, stocked: t("stocked")? },
        "mediaIds" => Q::MediaIds { recipe: t("recipe")? },
        other => return Err(format!("cooking rules query: unknown variant `{other}`")),
    };
    m.done()?;
    Ok(a)
}

fn read_blocks_query(v: Value) -> Result<blocks::BlocksQuery, String> {
    let (q, mut m) = Members::tagged(v, "q", "meal blocks query")?;
    let a = match q.as_str() {
        "plan" => {
            let mut names = Vec::new();
            if let Some(Value::Object(o)) = m.opt_value("names") {
                for (k, v) in o {
                    let i: usize = k.parse().map_err(|_| "a name's index is no number")?;
                    names.push((i, match v {
                        Value::Null => None,
                        Value::String(t) => Some(t),
                        _ => return Err("a name is no text".into()),
                    }));
                }
            }
            blocks::BlocksQuery::Plan { current: opt_text(&mut m, "current")?, settings: opt_text(&mut m, "settings")?, names }
        }
        "isMeal" => blocks::BlocksQuery::IsMeal { id: opt_text(&mut m, "id")? },
        other => return Err(format!("meal blocks query: unknown variant `{other}`")),
    };
    m.done()?;
    Ok(a)
}
