//! Card 5's shopping list, its own store (N2, 3897c, part 3; card 5 5.61, 5.62,
//! 794, 807, 1409e, 2945 step-f #4, 3300b, 3301 H5c, 0.1.106), on the tasks
//! part's session.
//!
//! * The items and the pantry per scope: the page's list
//!   (`aregoland_shopping_items`, `…_pantry`) and a profile's (`…_id_<identity>`).
//! * The merges: „bought" marks per person (two independent ticks both stay),
//!   an item (scalar fields last-write-wins over `updatedAt`, ticks always
//!   united, a manual item stays deleted, `clearedAt` only forward).
//! * The writers: a manual item, editing, deleting as a tombstone (at most 300
//!   kept), a person's tick (its own anchor strictly after the last one, never
//!   lifting `updatedAt`), clearing the bought ones, the pantry.
//! * The meal plan's projection and its reconcile (my own rows only, a cleared
//!   row back only for a meal planned after it, an empty plan never clears).
//!
//! What only the web holds comes in with the call: my device id in that list
//! (`me`), a new id, the meal plan, the recipes, whether cooking shops and
//! today. `Date.parse` of a tick's anchor is asked with `{need}`. What happens
//! around the store comes back in order: `shopChanged` (the change event),
//! `shopSync` / `shopSyncRemove` (the hand-overs to the own devices) and
//! `shopAnnounce` (the list to the household — that side is 3897an's).
//! Grouping by store and the rules around the announcement and the waiting
//! list are [`super::shopping_flow`]'s (4460ay).

use crate::doors::{families, keys, LocalKey};
use crate::js::JsObject;
use crate::jsv::jv::{type_error, Jv, U16};
use crate::viewmodel::CoreError;

use super::js::{def, get, gt, ge, iterate_or_empty, lt, or_undef, same, same_value_zero, to_str, truthy, undef};
use super::tasks::{obj, set, Session};

type R<T> = Result<T, CoreError>;

const REMOVED_CAP: usize = 300;

fn range_error() -> CoreError {
    CoreError::Format("RangeError: Invalid time value".into())
}

/// `String.prototype.trim` of a value that must be a string.
pub(crate) fn trim_of(v: Option<&Jv>) -> R<U16> {
    match def(v) {
        Some(Jv::Str(s)) => Ok(crate::cards::diary::entries::js_trim(s).to_vec()),
        None => Err(type_error("Cannot read properties of undefined (reading 'trim')")),
        Some(Jv::Null) => Err(type_error("Cannot read properties of null (reading 'trim')")),
        Some(_) => Err(type_error("trim is not a function")),
    }
}

/// `v?.trim() || undefined`.
fn trim_opt(v: Option<&Jv>) -> R<Option<Jv>> {
    match def(v) {
        None | Some(Jv::Null) => Ok(None),
        x => {
            let t = trim_of(x)?;
            Ok(if t.is_empty() { None } else { Some(Jv::Str(t)) })
        }
    }
}

/// `normalizeName(name)`: trimmed, lower case.
pub fn normalize(name: Option<&Jv>) -> R<U16> {
    Ok(crate::cards::passwords::passkeys::to_lower(&trim_of(name)?))
}

pub(crate) fn items_key(scope: Option<&Jv>) -> LocalKey {
    if truthy(scope) { families::AREGOLAND_SHOPPING_ITEMS_ID_.key(&String::from_utf16_lossy(&to_str(scope))) } else { keys::AREGOLAND_SHOPPING_ITEMS.clone() }
}

pub(crate) fn pantry_key(scope: Option<&Jv>) -> LocalKey {
    if truthy(scope) { families::AREGOLAND_SHOPPING_PANTRY_ID_.key(&String::from_utf16_lossy(&to_str(scope))) } else { keys::AREGOLAND_SHOPPING_PANTRY.clone() }
}

/// `(xs ?? []).find(x => x.k === v)` / `findIndex`.
pub(crate) fn find_by(list: &[Jv], k: &str, v: Option<&Jv>) -> R<Option<usize>> {
    for (i, x) in list.iter().enumerate() {
        if same(get(Some(x), k)?, v) {
            return Ok(Some(i));
        }
    }
    Ok(None)
}

/// `(a ?? "") > (b ?? "")`.
pub(crate) fn newer(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    let d = |v: Option<&Jv>| match def(v) {
        None | Some(Jv::Null) => Jv::s(""),
        Some(x) => x.clone(),
    };
    gt(Some(&d(a)), Some(&d(b)))
}

/// `mergeBought(a, b)`: per device the newest mark wins.
pub fn merge_bought(a: Option<&Jv>, b: Option<&Jv>) -> R<Jv> {
    let mut by: Vec<(Jv, Jv)> = Vec::new();
    for x in iterate_or_empty(a)? {
        let id = get(Some(&x), "deviceId").ok().flatten().cloned();
        if truthy(Some(&x)) && truthy(id.as_ref()) {
            let id = id.unwrap();
            match by.iter_mut().find(|(k, _)| same_value_zero(k, &id)) {
                Some(slot) => slot.1 = x.clone(),
                None => by.push((id, x.clone())),
            }
        }
    }
    for x in iterate_or_empty(b)? {
        if !truthy(Some(&x)) {
            continue;
        }
        let id = get(Some(&x), "deviceId")?.cloned();
        if !truthy(id.as_ref()) {
            continue;
        }
        let id = id.unwrap();
        match by.iter_mut().find(|(k, _)| same_value_zero(k, &id)) {
            Some(slot) => {
                if newer(get(Some(&x), "at")?, get(Some(&slot.1), "at")?) {
                    slot.1 = x.clone();
                }
            }
            None => by.push((id, x.clone())),
        }
    }
    Ok(Jv::Arr(by.into_iter().map(|(_, v)| v).collect()))
}

/// `x ?? []`.
pub(crate) fn or_empty(v: Option<&Jv>) -> Jv {
    match def(v) {
        None | Some(Jv::Null) => Jv::Arr(Vec::new()),
        Some(x) => x.clone(),
    }
}

/// `laterOf(a, b)`.
fn later_of(a: Option<&Jv>, b: Option<&Jv>) -> Option<Jv> {
    if !truthy(a) {
        return if truthy(b) { b.cloned() } else { None };
    }
    if !truthy(b) {
        return a.cloned();
    }
    if ge(a, b) { a.cloned() } else { b.cloned() }
}

/// `mergeShoppingItem(local, incoming)`.
pub fn merge_item(local: Option<&Jv>, incoming: Option<&Jv>) -> R<Jv> {
    let base = if newer(get(incoming, "updatedAt")?, get(local, "updatedAt")?) { incoming } else { local };
    let mut m = or_undef(base.cloned()).spread();
    m.set("boughtBy", merge_bought(Some(&or_empty(get(local, "boughtBy")?)), Some(&or_empty(get(incoming, "boughtBy")?)))?);
    if let Some(c) = later_of(get(local, "clearedAt")?, get(incoming, "clearedAt")?) {
        m.set("clearedAt", c);
    }
    let recipe = |v: Option<&Jv>| v.is_some_and(|x| x.is_str("recipe"));
    let manual = !recipe(get(local, "origin")?) || !recipe(get(incoming, "origin")?);
    if manual && (truthy(get(local, "removed")?) || truthy(get(incoming, "removed")?)) {
        m.set("removed", Jv::Bool(true));
    }
    Ok(Jv::Obj(m))
}

/// `shoppingItemChangedAt(item)`: the latest of every anchor.
pub fn changed_at(item: Option<&Jv>) -> R<Jv> {
    let mut at = match get(item, "updatedAt")? {
        None | Some(Jv::Null) => Jv::s(""),
        Some(x) => Jv::Str(to_str(Some(x))),
    };
    for b in iterate_or_empty(get(item, "boughtBy")?)? {
        if !truthy(Some(&b)) {
            continue;
        }
        if let Some(Jv::Str(s)) = get(Some(&b), "at")? {
            let s = Jv::Str(s.clone());
            if gt(Some(&s), Some(&at)) {
                at = s;
            }
        }
    }
    Ok(at)
}

/// `buyers(item)`: the marks that stand on bought.
pub fn buyers(item: Option<&Jv>) -> R<Vec<Jv>> {
    let mut out = Vec::new();
    for b in super::js::array_or_empty(get(item, "boughtBy")?, "(item.boughtBy ?? []).filter")?.iter() {
        if truthy(get(Some(b), "bought")?) {
            out.push(b.clone());
        }
    }
    Ok(out)
}

pub fn double_buy(item: Option<&Jv>) -> R<bool> {
    let mut ids: Vec<Jv> = Vec::new();
    for b in buyers(item)? {
        let id = or_undef(get(Some(&b), "deviceId")?.cloned());
        if !ids.iter().any(|x| same_value_zero(x, &id)) {
            ids.push(id);
        }
    }
    Ok(ids.len() >= 2)
}

/// `pantryStateOf(entry)`.
pub fn pantry_state(entry: Option<&Jv>) -> R<Jv> {
    let s = get(entry, "state")?;
    Ok(if s.is_some_and(|x| x.is_str("low") || x.is_str("empty")) { s.cloned().unwrap() } else { Jv::s("full") })
}

/// `computeNeededIngredients(meals, recipes, pantry, today)`.
pub fn needed(meals: Option<&Jv>, recipes: Option<&Jv>, pantry: &[Jv], today: Option<&Jv>) -> R<Vec<Jv>> {
    let mut by_id: Vec<(Jv, Jv)> = Vec::new();
    for r in super::js::array_or_empty(recipes, "recipes.map")?.iter() {
        let id = or_undef(get(Some(r), "id")?.cloned());
        match by_id.iter_mut().find(|(k, _)| same_value_zero(k, &id)) {
            Some(slot) => slot.1 = r.clone(),
            None => by_id.push((id, r.clone())),
        }
    }
    let recipe_of = |id: &Jv| by_id.iter().find(|(k, _)| same_value_zero(k, id)).map(|(_, r)| r.clone());
    let mut count: Vec<(Jv, f64)> = Vec::new();
    let mut planned_at: Vec<(Jv, Jv)> = Vec::new();
    for m in iterate_or_empty(meals)? {
        let rid = get(Some(&m), "recipeId")?.cloned();
        if lt(get(Some(&m), "date")?, today) || !truthy(rid.as_ref()) || recipe_of(rid.as_ref().unwrap()).is_none() {
            continue;
        }
        let rid = rid.unwrap();
        match count.iter_mut().find(|(k, _)| same_value_zero(k, &rid)) {
            Some(slot) => slot.1 += 1.0,
            None => count.push((rid.clone(), 1.0)),
        }
        let c = get(Some(&m), "createdAt")?.cloned();
        let at = if truthy(c.as_ref()) { c } else { get(Some(&m), "updatedAt")?.cloned() };
        let at = Jv::Str(if truthy(at.as_ref()) { to_str(at.as_ref()) } else { Vec::new() });
        let prev = planned_at.iter().find(|(k, _)| same_value_zero(k, &rid)).map(|(_, v)| v.clone()).unwrap_or(Jv::s(""));
        if gt(Some(&at), Some(&prev)) {
            match planned_at.iter_mut().find(|(k, _)| same_value_zero(k, &rid)) {
                Some(slot) => slot.1 = at,
                None => planned_at.push((rid.clone(), at)),
            }
        }
    }
    struct Ni {
        key: U16,
        o: JsObject<Jv>,
        refs: Vec<JsObject<Jv>>,
    }
    let mut by_key: Vec<Ni> = Vec::new();
    for (rid, n) in &count {
        let recipe = recipe_of(rid).unwrap();
        let p_at = planned_at.iter().find(|(k, _)| same_value_zero(k, rid)).map(|(_, v)| v.clone()).unwrap_or(Jv::s(""));
        let rname = get(Some(&recipe), "name")?.cloned();
        for ing in iterate_or_empty(get(Some(&recipe), "ingredients")?)? {
            let nm = match get(Some(&ing), "name")? {
                None | Some(Jv::Null) => Vec::new(),
                x => trim_of(x)?,
            };
            if nm.is_empty() {
                continue;
            }
            let key = crate::cards::passwords::passkeys::to_lower(&nm);
            if pantry.iter().any(|p| matches!(p, Jv::Str(s) if *s == key)) {
                continue;
            }
            let store = trim_opt(get(Some(&ing), "store")?)?;
            let amount = trim_opt(get(Some(&ing), "amount")?)?;
            let ni = match by_key.iter().position(|x| x.key == key) {
                Some(i) => {
                    let ni = &mut by_key[i];
                    if gt(Some(&p_at), ni.o.get("plannedAt")) {
                        ni.o.set("plannedAt", p_at.clone());
                    }
                    if !truthy(ni.o.get("store")) && store.is_some() {
                        set(&mut ni.o, "store", store.clone());
                    }
                    if !same(def(ni.o.get("amount")), amount.as_ref()) {
                        ni.o.set("amount", undef());
                    }
                    i
                }
                None => {
                    let mut o = JsObject::new();
                    o.set("key", Jv::Str(key.clone()));
                    o.set("name", Jv::Str(nm.clone()));
                    set(&mut o, "store", store.clone());
                    set(&mut o, "amount", amount.clone());
                    o.set("recipeRefs", Jv::Arr(Vec::new()));
                    o.set("plannedAt", p_at.clone());
                    by_key.push(Ni { key: key.clone(), o, refs: Vec::new() });
                    by_key.len() - 1
                }
            };
            let ni = &mut by_key[ni];
            match ni.refs.iter_mut().find(|r| same(def(r.get("recipeName")), rname.as_ref())) {
                Some(r) => r.set("count", Jv::Num(*n)),
                None => {
                    let mut r = JsObject::new();
                    set(&mut r, "recipeName", rname.clone());
                    r.set("count", Jv::Num(*n));
                    ni.refs.push(r);
                }
            }
        }
    }
    Ok(by_key
        .into_iter()
        .map(|mut ni| {
            ni.o.set("recipeRefs", Jv::Arr(ni.refs.into_iter().map(Jv::Obj).collect()));
            Jv::Obj(ni.o)
        })
        .collect())
}

/// The fallback answer of an action whose write the store refused.
pub struct Written {
    pub ret: Option<Jv>,
    pub refused: Option<Jv>,
}

impl<'a> Session<'a> {
    pub(crate) fn read_list(&self, key: &LocalKey) -> Vec<Jv> {
        match self.read(key) {
            Some(t) if !t.is_empty() => match Jv::parse(&t) {
                Some(Jv::Arr(a)) => a,
                _ => Vec::new(),
            },
            _ => Vec::new(),
        }
    }

    /// `loadShoppingItems(scope)`.
    pub fn shop_items(&self, scope: Option<&Jv>) -> Vec<Jv> {
        self.read_list(&items_key(scope))
    }

    /// `loadPantry(scope)`.
    pub fn shop_pantry(&self, scope: Option<&Jv>) -> Vec<Jv> {
        self.read_list(&pantry_key(scope))
    }

    /// `listShoppingScopes()`: the further identities with a list here.
    pub fn shop_scopes(&self) -> Vec<Jv> {
        let mut ids: Vec<U16> = Vec::new();
        for fam in [&families::AREGOLAND_SHOPPING_ITEMS_ID_, &families::AREGOLAND_SHOPPING_MEMBERS_ID_] {
            let prefix = fam.prefix();
            for k in self.cx.store.members(fam).unwrap_or_default() {
                let id: U16 = k.name()[prefix.len()..].encode_utf16().collect();
                if !id.is_empty() && !ids.contains(&id) {
                    ids.push(id);
                }
            }
        }
        ids.sort();
        ids.into_iter().map(Jv::Str).collect()
    }

    /// `saveShoppingItems(items, scope)`: the tombstones capped, the change event.
    pub(crate) fn save_items(&mut self, items: &[Jv], scope: Option<&Jv>) -> R<()> {
        let mut removed: Vec<(usize, Jv)> = Vec::new();
        for (i, it) in items.iter().enumerate() {
            if truthy(get(Some(it), "removed")?) {
                removed.push((i, it.clone()));
            }
        }
        let kept: Vec<Jv> = if removed.len() <= REMOVED_CAP {
            items.to_vec()
        } else {
            let mut sorted = Vec::new();
            for (i, it) in &removed {
                sorted.push((*i, get(Some(it), "updatedAt")?.cloned(), it.clone()));
            }
            // `(a.updatedAt < b.updatedAt ? 1 : -1)`: the newest first.
            sorted.sort_by(|a, b| if lt(a.1.as_ref(), b.1.as_ref()) { std::cmp::Ordering::Greater } else if lt(b.1.as_ref(), a.1.as_ref()) { std::cmp::Ordering::Less } else { std::cmp::Ordering::Equal });
            let mut drop: Vec<Jv> = Vec::new();
            for (_, _, it) in sorted.into_iter().skip(REMOVED_CAP) {
                drop.push(or_undef(get(Some(&it), "id")?.cloned()));
            }
            let mut out = Vec::new();
            for it in items {
                let id = or_undef(get(Some(it), "id")?.cloned());
                if !drop.iter().any(|d| same_value_zero(d, &id)) {
                    out.push(it.clone());
                }
            }
            out
        };
        self.write(&items_key(scope), super::store::stringify(&Jv::Arr(kept)).unwrap_or_default());
        self.effect("shopChanged", vec![]);
        Ok(())
    }

    pub(crate) fn save_pantry(&mut self, entries: &[Jv], scope: Option<&Jv>) {
        self.write(&pantry_key(scope), super::store::stringify(&Jv::Arr(entries.to_vec())).unwrap_or_default());
        self.effect("shopChanged", vec![]);
    }

    /// `syncItem(item, scope)`.
    pub(crate) fn sync_item(&mut self, item: &Jv, scope: Option<&Jv>) -> R<()> {
        if truthy(scope) {
            let id = get(Some(item), "id")?.cloned();
            let at = changed_at(Some(item))?;
            let w = wrap(scope, id.as_ref(), item, at);
            self.effect("shopSync", vec![("pot", Jv::s("shopping_item_identity")), ("entry", w)]);
        } else {
            self.effect("shopSync", vec![("pot", Jv::s("shopping_item")), ("entry", item.clone())]);
        }
        Ok(())
    }

    fn sync_pantry(&mut self, entry: &Jv, scope: Option<&Jv>) -> R<()> {
        if truthy(scope) {
            let id = get(Some(entry), "id")?.cloned();
            let at = match get(Some(entry), "updatedAt")? {
                None | Some(Jv::Null) => Jv::s(""),
                Some(x) => x.clone(),
            };
            let w = wrap(scope, id.as_ref(), entry, at);
            self.effect("shopSync", vec![("pot", Jv::s("shopping_pantry_identity")), ("entry", w)]);
        } else {
            self.effect("shopSync", vec![("pot", Jv::s("shopping_pantry")), ("entry", entry.clone())]);
        }
        Ok(())
    }

    pub(crate) fn announce(&mut self, scope: Option<&Jv>, silent: bool) {
        let mut m = vec![("scope", or_undef(scope.cloned()))];
        if silent {
            m.push(("silent", Jv::Bool(true)));
        }
        self.effect("shopAnnounce", m);
    }

    pub(crate) fn now_jv(&self) -> Jv {
        self.now_iso()
    }

    /// `new Date(Date.parse(at) + 1).toISOString()`.
    pub(crate) fn one_after(&mut self, at: Option<&Jv>) -> R<Jv> {
        let ms = self.clock.parse(&to_str(at));
        if !self.clock.need.is_empty() {
            // Asked: this pass is thrown away once the answer is there.
            return Ok(Jv::s(""));
        }
        let t = ms + 1.0;
        if !t.is_finite() || t.abs() > 8.64e15 {
            return Err(range_error());
        }
        Ok(Jv::s(&crate::js::iso(t as i64)))
    }

    /// `addManualItem(input, scope)`.
    pub fn shop_add(&mut self, input: Option<&Jv>, scope: Option<&Jv>, new_id: Option<&Jv>) -> R<Written> {
        let name = trim_of(get(input, "name")?)?;
        if name.is_empty() {
            return Ok(Written { ret: None, refused: None });
        }
        let mut items = self.shop_items(scope);
        let mut id = "m:".encode_utf16().collect::<U16>();
        id.extend(to_str(new_id));
        let item = obj(vec![
            ("id", Jv::Str(id)),
            ("key", Jv::Str(crate::cards::passwords::passkeys::to_lower(&name))),
            ("name", Jv::Str(name)),
            ("store", or_undef(trim_opt(get(input, "store")?)?)),
            ("amount", or_undef(trim_opt(get(input, "amount")?)?)),
            ("origin", Jv::s("manual")),
            ("boughtBy", Jv::Arr(Vec::new())),
            ("updatedAt", self.now_jv()),
        ]);
        items.push(item.clone());
        self.save_items(&items, scope)?;
        self.sync_item(&item, scope)?;
        self.announce(scope, false);
        Ok(Written { ret: Some(item), refused: None })
    }

    /// `updateItem(id, patch, scope)`.
    pub fn shop_update(&mut self, id: Option<&Jv>, patch: Option<&Jv>, scope: Option<&Jv>) -> R<Written> {
        let mut items = self.shop_items(scope);
        let Some(idx) = find_by(&items, "id", id)? else { return Ok(Written { ret: None, refused: None }) };
        let cur = items[idx].clone();
        let pname = get(patch, "name")?.cloned();
        let name = match &pname {
            Some(p) => Jv::Str(trim_of(Some(p))?),
            None => or_undef(get(Some(&cur), "name")?.cloned()),
        };
        if pname.is_some() && !truthy(Some(&name)) {
            return Ok(Written { ret: Some(cur.clone()), refused: Some(cur) });
        }
        let mut next = cur.spread();
        next.set("name", name.clone());
        next.set("key", match &pname {
            Some(_) => Jv::Str(normalize(Some(&name))?),
            None => or_undef(get(Some(&cur), "key")?.cloned()),
        });
        for k in ["store", "amount"] {
            let v = match get(patch, k)? {
                Some(p) => {
                    let t = trim_of(Some(p))?;
                    if t.is_empty() { undef() } else { Jv::Str(t) }
                }
                None => or_undef(get(Some(&cur), k)?.cloned()),
            };
            next.set(k, v);
        }
        next.set("updatedAt", self.now_jv());
        let next = Jv::Obj(next);
        items[idx] = next.clone();
        self.save_items(&items, scope)?;
        self.sync_item(&next, scope)?;
        self.announce(scope, false);
        Ok(Written { ret: Some(next), refused: Some(cur) })
    }

    /// `removeItem(id, scope)`: a tombstone.
    pub fn shop_remove(&mut self, id: Option<&Jv>, scope: Option<&Jv>) -> R<()> {
        let mut items = self.shop_items(scope);
        let Some(idx) = find_by(&items, "id", id)? else { return Ok(()) };
        if truthy(get(Some(&items[idx]), "removed")?) {
            return Ok(());
        }
        let mut next = items[idx].spread();
        next.set("removed", Jv::Bool(true));
        next.set("updatedAt", self.now_jv());
        let next = Jv::Obj(next);
        items[idx] = next.clone();
        self.save_items(&items, scope)?;
        self.sync_item(&next, scope)?;
        self.announce(scope, false);
        Ok(())
    }

    /// `setBought(id, who, bought, scope)`.
    pub fn shop_set_bought(&mut self, id: Option<&Jv>, who: Option<&Jv>, bought: Option<&Jv>, scope: Option<&Jv>) -> R<Written> {
        let mut items = self.shop_items(scope);
        let Some(idx) = find_by(&items, "id", id)? else { return Ok(Written { ret: None, refused: None }) };
        let cur = items[idx].clone();
        let dev = get(who, "deviceId")?.cloned();
        let marks = or_empty(get(Some(&cur), "boughtBy")?);
        let prev = match find_by(&super::js::iterate(Some(&marks))?, "deviceId", dev.as_ref())? {
            Some(i) => super::js::iterate(Some(&marks))?.get(i).cloned(),
            None => None,
        };
        let mut at = self.now_jv();
        if let Some(p) = &prev {
            let pat = get(Some(p), "at")?.cloned();
            if ge(pat.as_ref(), Some(&at)) {
                at = self.one_after(pat.as_ref())?;
            }
        }
        let mark = obj(vec![("deviceId", or_undef(dev)), ("name", or_undef(get(who, "name")?.cloned())), ("at", at), ("bought", or_undef(bought.cloned()))]);
        let mut next = cur.spread();
        next.set("boughtBy", merge_bought(Some(&marks), Some(&Jv::Arr(vec![mark])))?);
        let next = Jv::Obj(next);
        items[idx] = next.clone();
        self.save_items(&items, scope)?;
        self.sync_item(&next, scope)?;
        self.announce(scope, false);
        Ok(Written { ret: Some(next), refused: Some(cur) })
    }

    /// `clearBoughtItems(scope)`: the number cleared.
    pub fn shop_clear_bought(&mut self, scope: Option<&Jv>) -> R<Written> {
        let mut items = self.shop_items(scope);
        let now = self.now_jv();
        let mut to_sync = Vec::new();
        for it in items.iter_mut() {
            if truthy(get(Some(it), "removed")?) || buyers(Some(it))?.is_empty() {
                continue;
            }
            let mut next = it.spread();
            next.set("removed", Jv::Bool(true));
            next.set("clearedAt", now.clone());
            next.set("updatedAt", now.clone());
            *it = Jv::Obj(next);
            to_sync.push(it.clone());
        }
        if to_sync.is_empty() {
            return Ok(Written { ret: Some(Jv::Num(0.0)), refused: None });
        }
        self.save_items(&items, scope)?;
        for it in &to_sync {
            self.sync_item(it, scope)?;
        }
        self.announce(scope, false);
        Ok(Written { ret: Some(Jv::Num(to_sync.len() as f64)), refused: Some(Jv::Num(0.0)) })
    }

    pub fn shop_in_pantry(&self, key: Option<&Jv>, scope: Option<&Jv>, stocked: bool) -> R<bool> {
        for p in self.shop_pantry(scope) {
            if same(get(Some(&p), "id")?, key) && (!stocked || pantry_state(Some(&p))?.is_str("full")) {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// `setPantryState(name, state, scope)`.
    pub fn shop_pantry_state(&mut self, name: Option<&Jv>, state: Option<&Jv>, scope: Option<&Jv>) -> R<Written> {
        let key = normalize(name)?;
        if key.is_empty() {
            return Ok(Written { ret: Some(Jv::Bool(false)), refused: None });
        }
        let key = Jv::Str(key);
        let mut p = self.shop_pantry(scope);
        let idx = find_by(&p, "id", Some(&key))?;
        let shown = match idx {
            Some(i) => or_undef(get(Some(&p[i]), "name")?.cloned()),
            None => Jv::Str(trim_of(name)?),
        };
        let entry = obj(vec![("id", key), ("name", shown), ("state", or_undef(state.cloned())), ("updatedAt", self.now_jv())]);
        match idx {
            Some(i) => p[i] = entry.clone(),
            None => p.push(entry.clone()),
        }
        self.save_pantry(&p, scope);
        self.sync_pantry(&entry, scope)?;
        Ok(Written { ret: Some(Jv::Bool(true)), refused: Some(Jv::Bool(false)) })
    }

    /// `addToPantry(name, scope)`.
    pub fn shop_pantry_add(&mut self, name: Option<&Jv>, scope: Option<&Jv>) -> R<()> {
        let key = normalize(name)?;
        if key.is_empty() {
            return Ok(());
        }
        let key = Jv::Str(key);
        let mut p = self.shop_pantry(scope);
        if find_by(&p, "id", Some(&key))?.is_some() {
            return Ok(());
        }
        let entry = obj(vec![("id", key), ("name", Jv::Str(trim_of(name)?)), ("updatedAt", self.now_jv())]);
        p.push(entry.clone());
        self.save_pantry(&p, scope);
        self.sync_pantry(&entry, scope)
    }

    /// `removeFromPantry(key, scope)`.
    pub fn shop_pantry_remove(&mut self, key: Option<&Jv>, scope: Option<&Jv>) -> R<()> {
        let p = self.shop_pantry(scope);
        let mut next = Vec::new();
        for x in &p {
            if !same(get(Some(x), "id")?, key) {
                next.push(x.clone());
            }
        }
        if next.len() == p.len() {
            return Ok(());
        }
        self.save_pantry(&next, scope);
        let (pot, id) = if truthy(scope) {
            let mut s = to_str(scope);
            s.push(b'|' as u16);
            s.extend(to_str(key));
            ("shopping_pantry_identity", Jv::Str(s))
        } else {
            ("shopping_pantry", or_undef(key.cloned()))
        };
        self.effect("shopSyncRemove", vec![("pot", Jv::s(pot)), ("id", id)]);
        Ok(())
    }

    /// `reconcileFromMealPlan()`, with the plan, the recipes, the cooking
    /// switch, today and my device id handed in.
    pub fn shop_reconcile(&mut self, meals: Option<&Jv>, recipes: Option<&Jv>, shops: Option<&Jv>, today: Option<&Jv>, me: Option<&Jv>) -> R<()> {
        let mut items = self.shop_items(None);
        let mut full = Vec::new();
        for p in self.shop_pantry(None) {
            if pantry_state(Some(&p))?.is_str("full") {
                full.push(or_undef(get(Some(&p), "id")?.cloned()));
            }
        }
        let mut cleared: Vec<(Jv, Jv)> = Vec::new();
        for x in &items {
            let c = get(Some(x), "clearedAt")?.cloned();
            if truthy(c.as_ref()) {
                let id = or_undef(get(Some(x), "id")?.cloned());
                match cleared.iter_mut().find(|(k, _)| same_value_zero(k, &id)) {
                    Some(slot) => slot.1 = c.unwrap(),
                    None => cleared.push((id, c.unwrap())),
                }
            }
        }
        let empty = Jv::Arr(Vec::new());
        let planned = if truthy(shops) { meals } else { Some(&empty) };
        let mut need = Vec::new();
        for ni in needed(planned, recipes, &full, today)? {
            let mut rid = "r:".encode_utf16().collect::<U16>();
            rid.extend(to_str(ni.get("key")));
            let c = cleared.iter().find(|(k, _)| same_value_zero(k, &Jv::Str(rid.clone()))).map(|(_, v)| v.clone());
            if c.is_none() || gt(ni.get("plannedAt"), c.as_ref()) {
                need.push(ni);
            }
        }
        let me_v = if truthy(me) { me.cloned() } else { None };
        let owned = |it: &Jv| -> R<bool> {
            let p = get(Some(it), "projectedBy")?;
            Ok(!truthy(p) || same(p, me))
        };
        let now = self.now_jv();
        let mut changed = false;
        let mut to_sync: Vec<usize> = Vec::new();
        for ni in &need {
            let mut id = "r:".encode_utf16().collect::<U16>();
            id.extend(to_str(ni.get("key")));
            let id = Jv::Str(id);
            let refs = or_undef(ni.get("recipeRefs").cloned());
            let refs_json = super::store::stringify(&refs).unwrap_or_default();
            match find_by(&items, "id", Some(&id))? {
                None => {
                    let item = obj(vec![
                        ("id", id),
                        ("key", or_undef(ni.get("key").cloned())),
                        ("name", or_undef(ni.get("name").cloned())),
                        ("store", or_undef(def(ni.get("store")).cloned())),
                        ("amount", or_undef(def(ni.get("amount")).cloned())),
                        ("origin", Jv::s("recipe")),
                        ("projectedBy", or_undef(me_v.clone())),
                        ("recipeRefs", refs),
                        ("boughtBy", Jv::Arr(Vec::new())),
                        ("updatedAt", now.clone()),
                    ]);
                    items.push(item);
                    changed = true;
                    to_sync.push(items.len() - 1);
                }
                Some(idx) => {
                    let cur = items[idx].clone();
                    let removed = truthy(get(Some(&cur), "removed")?);
                    if !owned(&cur)? && !removed {
                        continue;
                    }
                    let cur_refs = or_empty(get(Some(&cur), "recipeRefs")?);
                    let dirty = !same(get(Some(&cur), "name")?, def(ni.get("name")))
                        || !same(get(Some(&cur), "store")?, def(ni.get("store")))
                        || !same(get(Some(&cur), "amount")?, def(ni.get("amount")))
                        || !get(Some(&cur), "origin")?.is_some_and(|o| o.is_str("recipe"))
                        || !same(get(Some(&cur), "projectedBy")?, me_v.as_ref())
                        || matches!(get(Some(&cur), "removed")?, Some(Jv::Bool(true)))
                        || super::store::stringify(&cur_refs).unwrap_or_default() != refs_json;
                    if !dirty {
                        continue;
                    }
                    let mut next = cur.spread();
                    for k in ["name", "key", "store", "amount"] {
                        next.set(k, or_undef(def(ni.get(k)).cloned()));
                    }
                    next.set("origin", Jv::s("recipe"));
                    next.set("projectedBy", or_undef(me_v.clone()));
                    next.set("recipeRefs", refs);
                    next.set("removed", undef());
                    next.set("updatedAt", now.clone());
                    if removed && truthy(get(Some(&cur), "clearedAt")?) {
                        let mut marks = Vec::new();
                        for b in super::js::array_or_empty(Some(&or_empty(get(Some(&cur), "boughtBy")?)), "(cur.boughtBy ?? []).map")?.iter() {
                            if !truthy(get(Some(b), "bought")?) {
                                marks.push(b.clone());
                                continue;
                            }
                            let bat = get(Some(b), "at")?.cloned();
                            let at = if ge(bat.as_ref(), Some(&now)) { self.one_after(bat.as_ref())? } else { now.clone() };
                            let mut m = b.spread();
                            m.set("bought", Jv::Bool(false));
                            m.set("at", at);
                            marks.push(Jv::Obj(m));
                        }
                        next.set("boughtBy", Jv::Arr(marks));
                    }
                    items[idx] = Jv::Obj(next);
                    changed = true;
                    to_sync.push(idx);
                }
            }
        }
        let meal_count = match def(meals) {
            Some(Jv::Arr(a)) => a.len(),
            _ => 0,
        };
        if meal_count > 0 {
            for i in 0..items.len() {
                let it = items[i].clone();
                if !get(Some(&it), "origin")?.is_some_and(|o| o.is_str("recipe")) || truthy(get(Some(&it), "removed")?) {
                    continue;
                }
                let key = get(Some(&it), "key")?.cloned();
                if need.iter().any(|n| same(n.get("key"), key.as_ref())) {
                    continue;
                }
                if !buyers(Some(&it))?.is_empty() || !owned(&it)? {
                    continue;
                }
                let mut o = it.spread();
                o.set("removed", Jv::Bool(true));
                o.set("updatedAt", now.clone());
                items[i] = Jv::Obj(o);
                changed = true;
                to_sync.push(i);
            }
        }
        if changed {
            self.save_items(&items, None)?;
            for i in to_sync {
                let it = items[i].clone();
                self.effect("shopSync", vec![("pot", Jv::s("shopping_item")), ("entry", it)]);
            }
            self.announce(None, true);
        }
        Ok(())
    }
}

/// `wrap(scope, id, entry, updatedAt)`: an entry of a profile's list on the way.
pub(crate) fn wrap(scope: Option<&Jv>, id: Option<&Jv>, entry: &Jv, at: Jv) -> Jv {
    let mut key = to_str(scope);
    key.push(b'|' as u16);
    key.extend(to_str(id));
    obj(vec![("key", Jv::Str(key)), ("identityId", or_undef(scope.cloned())), ("entry", entry.clone()), ("updatedAt", at)])
}

/// The question names of this piece.
pub fn query(s: &mut Session, q: &str, g: &dyn Fn(&str) -> Option<Jv>) -> R<Option<Option<Jv>>> {
    let list = |v: Vec<Jv>| Some(Jv::Arr(v));
    Ok(Some(match q {
        "shopItems" => list(s.shop_items(g("scope").as_ref())),
        "shopPantry" => list(s.shop_pantry(g("scope").as_ref())),
        "shopScopes" => list(s.shop_scopes()),
        "shopMergeBought" => Some(merge_bought(g("a").as_ref(), g("b").as_ref())?),
        "shopMergeItem" => Some(merge_item(g("local").as_ref(), g("incoming").as_ref())?),
        "shopChangedAt" => Some(changed_at(g("item").as_ref())?),
        "shopInPantry" => Some(Jv::Bool(s.shop_in_pantry(g("key").as_ref(), g("scope").as_ref(), false)?)),
        "shopStocked" => Some(Jv::Bool(s.shop_in_pantry(g("key").as_ref(), g("scope").as_ref(), true)?)),
        "shopPantryStateOf" => Some(pantry_state(g("entry").as_ref())?),
        "shopBuyers" => list(buyers(g("item").as_ref())?),
        "shopDoubleBuy" => Some(Jv::Bool(double_buy(g("item").as_ref())?)),
        "shopNormalize" => Some(Jv::Str(normalize(g("name").as_ref())?)),
        "shopNeeded" => {
            let pantry = super::js::iterate_or_empty(g("pantry").as_ref())?;
            list(needed(g("meals").as_ref(), g("recipes").as_ref(), &pantry, g("today").as_ref())?)
        }
        _ => return super::shopping_flow::query(s, q, g),
    }))
}

/// The action names of this piece: the answer and the answer if the store
/// refuses the write.
pub fn act(s: &mut Session, q: &str, g: &dyn Fn(&str) -> Option<Jv>) -> R<Option<Written>> {
    let none = || Written { ret: None, refused: None };
    Ok(Some(match q {
        "shopAdd" => s.shop_add(g("input").as_ref(), g("scope").as_ref(), g("newId").as_ref())?,
        "shopUpdate" => s.shop_update(g("id").as_ref(), g("patch").as_ref(), g("scope").as_ref())?,
        "shopRemove" => {
            s.shop_remove(g("id").as_ref(), g("scope").as_ref())?;
            none()
        }
        "shopSetBought" => s.shop_set_bought(g("id").as_ref(), g("who").as_ref(), g("bought").as_ref(), g("scope").as_ref())?,
        "shopClearBought" => s.shop_clear_bought(g("scope").as_ref())?,
        "shopPantryState" => s.shop_pantry_state(g("name").as_ref(), g("state").as_ref(), g("scope").as_ref())?,
        "shopPantryAdd" => {
            s.shop_pantry_add(g("name").as_ref(), g("scope").as_ref())?;
            none()
        }
        "shopPantryRemove" => {
            s.shop_pantry_remove(g("key").as_ref(), g("scope").as_ref())?;
            none()
        }
        "shopAlwaysStocked" => {
            let item = g("item");
            let name = get(item.as_ref(), "name")?.cloned();
            let id = get(item.as_ref(), "id")?.cloned();
            s.shop_pantry_add(name.as_ref(), g("scope").as_ref())?;
            s.shop_remove(id.as_ref(), g("scope").as_ref())?;
            none()
        }
        "shopReconcile" => {
            s.shop_reconcile(g("meals").as_ref(), g("recipes").as_ref(), g("shops").as_ref(), g("today").as_ref(), g("me").as_ref())?;
            none()
        }
        _ => return super::household::act(s, q, g),
    }))
}
