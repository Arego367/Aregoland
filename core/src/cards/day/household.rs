//! Card 5's shopping list shared with the household (N2, 3897an, part 3 second
//! piece; card 5 5.62, 864, 1409e, 2944f #1, 2945 step-i, 3301 H5c, P16), on
//! the tasks part's session beside the list's own store (`shopping.rs`).
//!
//! * The roster `aregoland_shopping_members(_id_<identity>)`: the active
//!   members, whether it is shared, the recipients; the merge (per device the
//!   newer entry, a leave stays a tombstone); adding a person (the stamp
//!   strictly over a tombstone, me ensured in it) and removing one (the
//!   announcement goes to the roster from before).
//! * Whether a sender belongs to the household: account-wide in my roster,
//!   never one I removed, the bootstrap only while I have none and only with
//!   me in the arriving roster (2944f #1).
//! * A received household packet: only items and members whole in shape are
//!   taken, a locally removed member is not revived, a row is merged per
//!   field, a tombstone without a row of mine is skipped. It is not sent on;
//!   only joining announces the list once (7077): my „Annehmen"
//!   (`shopJoined`), or a packet let in without a tap that takes me into a
//!   household while I had none (`shopReceivedDirect`). And what a packet
//!   really changed here goes on to the members its sender does not reach
//!   (7077k): the roster holds only people one knows, so two members who are
//!   no contacts of each other meet only through a common one.
//! * The pending outbox per line (only the newest version; taken out only if
//!   it still holds what was sent — 2945 step-i).
//! * The device-sync pots' apply: the page's item pot and the identity-tagged
//!   pots of a profile's list (the tag must name the entry).
//!
//! What only the web holds comes in with the call: my device id and my name in
//! that list, the name a contact is added under. Whether a device is the
//! sender's person (card 4's index) is asked with `{need}`. The announcement
//! itself stays on the web (the own-name gate is card 4's, the event is the
//! transport's): `shopAnnounce` / `shopAnnounceTo` say whom, the web builds
//! the payload from `shopPayload`.

use crate::doors::{families, keys, LocalKey};
use crate::jsv::jv::Jv;
use crate::viewmodel::CoreError;

use super::js::{array_or_empty, def, get, iterate_or_empty, or_undef, same, same_value_zero, to_str, truthy, undef};
use super::shopping::{find_by, merge_item, newer, normalize, trim_of, wrap, Written};
use super::tasks::{obj, Session};

/// What a received household packet changed here.
#[derive(Default)]
struct Took {
    changed: bool,
    /// A person did it (an entry made by hand, a „bought" mark) — not only a
    /// meal plan reckoned again or the roster, which wake nobody.
    by_hand: bool,
}

type R<T> = Result<T, CoreError>;

fn members_key(scope: Option<&Jv>) -> LocalKey {
    if truthy(scope) { families::AREGOLAND_SHOPPING_MEMBERS_ID_.key(&String::from_utf16_lossy(&to_str(scope))) } else { keys::AREGOLAND_SHOPPING_MEMBERS.clone() }
}

fn json(v: &Jv) -> String {
    super::store::stringify(v).unwrap_or_default()
}

/// `mergeShoppingMembers(a, b)`: per device the newer entry.
pub fn merge_members(a: Option<&Jv>, b: Option<&Jv>) -> R<Vec<Jv>> {
    let mut by: Vec<(Jv, Jv)> = Vec::new();
    for (i, list) in [a, b].into_iter().enumerate() {
        for m in iterate_or_empty(list)? {
            if !truthy(Some(&m)) {
                continue;
            }
            let id = get(Some(&m), "deviceId")?.cloned();
            if !truthy(id.as_ref()) {
                continue;
            }
            let id = id.unwrap();
            match by.iter_mut().find(|(k, _)| same_value_zero(k, &id)) {
                Some(slot) => {
                    if i == 0 || newer(get(Some(&m), "updatedAt")?, get(Some(&slot.1), "updatedAt")?) {
                        slot.1 = m.clone();
                    }
                }
                None => by.push((id, m.clone())),
            }
        }
    }
    Ok(by.into_iter().map(|(_, m)| m).collect())
}

/// `sanitizeBought(raw)`: only marks whole in shape.
fn sanitize_bought(raw: Option<&Jv>) -> R<Vec<Jv>> {
    let Some(Jv::Arr(list)) = def(raw) else { return Ok(Vec::new()) };
    let mut out = Vec::new();
    for b in list {
        if !truthy(Some(b)) {
            continue;
        }
        let (dev, at) = (get(Some(b), "deviceId")?.cloned(), get(Some(b), "at")?.cloned());
        if !matches!(&dev, Some(Jv::Str(s)) if !s.is_empty()) || !matches!(at, Some(Jv::Str(_))) {
            continue;
        }
        let name = match get(Some(b), "name")? {
            Some(Jv::Str(s)) => Jv::Str(s.clone()),
            _ => Jv::s(""),
        };
        out.push(obj(vec![("deviceId", dev.unwrap()), ("name", name), ("at", at.unwrap()), ("bought", Jv::Bool(matches!(get(Some(b), "bought")?, Some(Jv::Bool(true)))))]));
    }
    Ok(out)
}

fn str_or_none(v: Option<&Jv>) -> Jv {
    match def(v) {
        Some(Jv::Str(s)) if !s.is_empty() => Jv::Str(s.clone()),
        _ => undef(),
    }
}

/// `sanitizeItem(raw)`: an item whole in shape, else `null`.
fn sanitize_item(s: &Session, raw: &Jv) -> R<Option<Jv>> {
    let opt = |k: &str| -> Option<Jv> {
        match raw {
            Jv::Obj(o) => def(o.get(k)).cloned(),
            _ => None,
        }
    };
    if !truthy(Some(raw)) {
        return Ok(None);
    }
    let id = opt("id");
    let name = opt("name");
    if !matches!(&id, Some(Jv::Str(x)) if !x.is_empty()) || !matches!(name, Some(Jv::Str(_))) {
        return Ok(None);
    }
    let origin = if opt("origin").is_some_and(|o| o.is_str("recipe")) { "recipe" } else { "manual" };
    let key = match opt("key") {
        Some(Jv::Str(k)) if !k.is_empty() => Jv::Str(k),
        _ => Jv::Str(normalize(name.as_ref())?),
    };
    let refs = match opt("recipeRefs") {
        Some(Jv::Arr(list)) => {
            let mut out = Vec::new();
            for r in &list {
                if !truthy(Some(r)) {
                    continue;
                }
                let (n, c) = (get(Some(r), "recipeName")?.cloned(), get(Some(r), "count")?.cloned());
                if matches!(n, Some(Jv::Str(_))) && matches!(c, Some(Jv::Num(_))) {
                    out.push(obj(vec![("recipeName", n.unwrap()), ("count", c.unwrap())]));
                }
            }
            Jv::Arr(out)
        }
        _ => undef(),
    };
    let updated = match opt("updatedAt") {
        Some(Jv::Str(x)) => Jv::Str(x),
        _ => s.now_jv(),
    };
    Ok(Some(obj(vec![
        ("id", id.unwrap()),
        ("key", key),
        ("name", name.unwrap()),
        ("store", str_or_none(opt("store").as_ref())),
        ("amount", str_or_none(opt("amount").as_ref())),
        ("origin", Jv::s(origin)),
        ("projectedBy", str_or_none(opt("projectedBy").as_ref())),
        ("recipeRefs", refs),
        ("boughtBy", Jv::Arr(sanitize_bought(opt("boughtBy").as_ref())?)),
        ("updatedAt", updated),
        ("removed", if opt("removed").is_some_and(|r| matches!(r, Jv::Bool(true))) { Jv::Bool(true) } else { undef() }),
        ("clearedAt", str_or_none(opt("clearedAt").as_ref())),
    ])))
}

/// `sanitizeMembers(raw)`: only entries whole in shape.
fn sanitize_members(raw: Option<&Jv>) -> R<Vec<Jv>> {
    let Some(Jv::Arr(list)) = def(raw) else { return Ok(Vec::new()) };
    let mut out = Vec::new();
    for m in list {
        if !truthy(Some(m)) {
            continue;
        }
        let (dev, at) = (get(Some(m), "deviceId")?.cloned(), get(Some(m), "updatedAt")?.cloned());
        if !matches!(&dev, Some(Jv::Str(x)) if !x.is_empty()) || !matches!(at, Some(Jv::Str(_))) {
            continue;
        }
        let name = match get(Some(m), "name")? {
            Some(Jv::Str(x)) => Jv::Str(x.clone()),
            _ => Jv::s(""),
        };
        let removed = if matches!(get(Some(m), "removed")?, Some(Jv::Bool(true))) { Jv::Bool(true) } else { undef() };
        out.push(obj(vec![("deviceId", dev.unwrap()), ("name", name), ("updatedAt", at.unwrap()), ("removed", removed)]));
    }
    Ok(out)
}

impl<'a> Session<'a> {
    /// `loadShoppingMembers(scope)`.
    pub fn shop_members(&self, scope: Option<&Jv>) -> Vec<Jv> {
        self.read_list(&members_key(scope))
    }

    /// `activeMembers(scope)`.
    pub fn shop_active(&self, scope: Option<&Jv>) -> R<Vec<Jv>> {
        let mut out = Vec::new();
        for m in self.shop_members(scope) {
            if !truthy(get(Some(&m), "removed")?) {
                out.push(m);
            }
        }
        Ok(out)
    }

    /// `isHouseholdShared(scope)`.
    pub fn shop_shared(&self, scope: Option<&Jv>, me: Option<&Jv>) -> R<bool> {
        for m in self.shop_active(scope)? {
            let id = get(Some(&m), "deviceId")?;
            if truthy(id) && !same(id, me) {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// `shoppingRecipientDevices(scope)`.
    pub fn shop_recipients(&self, scope: Option<&Jv>, me: Option<&Jv>) -> R<Vec<Jv>> {
        let mut out = Vec::new();
        for m in self.shop_active(scope)? {
            let id = get(Some(&m), "deviceId")?;
            if truthy(id) && !same(id, me) {
                out.push(id.cloned().unwrap());
            }
        }
        Ok(out)
    }

    fn save_members(&mut self, members: &[Jv], scope: Option<&Jv>) {
        self.write(&members_key(scope), json(&Jv::Arr(members.to_vec())));
        self.effect("shopChanged", vec![]);
    }

    fn sync_member(&mut self, m: &Jv, scope: Option<&Jv>) -> R<()> {
        if truthy(scope) {
            let id = get(Some(m), "deviceId")?.cloned();
            let at = match get(Some(m), "updatedAt")? {
                None | Some(Jv::Null) => Jv::s(""),
                Some(x) => x.clone(),
            };
            let w = wrap(scope, id.as_ref(), m, at);
            self.effect("shopSync", vec![("pot", Jv::s("shopping_member_identity")), ("entry", w)]);
        } else {
            self.effect("shopSync", vec![("pot", Jv::s("shopping_member")), ("entry", m.clone())]);
        }
        Ok(())
    }

    /// `addShoppingMember(deviceId, name, scope)`; `wired` = `wireName(name.trim())`.
    pub fn shop_add_member(&mut self, device: Option<&Jv>, wired: Option<&Jv>, scope: Option<&Jv>, me: Option<&Jv>, my_name: Option<&Jv>) -> R<()> {
        let id = Jv::Str(trim_of(device)?);
        if !truthy(Some(&id)) || same(Some(&id), me) {
            return Ok(());
        }
        let current = self.shop_members(scope);
        let cur = match find_by(&current, "deviceId", Some(&id))? {
            Some(i) => Some(current[i].clone()),
            None => None,
        };
        let mut at = self.now_jv();
        if let Some(c) = &cur {
            let cat = get(Some(c), "updatedAt")?.cloned();
            if truthy(cat.as_ref()) && super::js::ge(cat.as_ref(), Some(&at)) {
                at = self.one_after(cat.as_ref())?;
            }
        }
        let name = if truthy(wired) {
            wired.cloned().unwrap()
        } else {
            match &cur {
                Some(c) if truthy(get(Some(c), "name")?) => get(Some(c), "name")?.cloned().unwrap(),
                _ => Jv::s(""),
            }
        };
        let entry = obj(vec![("deviceId", id), ("name", name), ("updatedAt", at)]);
        let mut members = merge_members(Some(&Jv::Arr(current)), Some(&Jv::Arr(vec![entry])))?;
        // `ensureSelfMember`: me in the roster, so the others know I belong.
        if truthy(me) {
            let mine = find_by(&members, "deviceId", me)?;
            let active = match mine {
                Some(i) => !truthy(get(Some(&members[i]), "removed")?),
                None => false,
            };
            if !active {
                let self_entry = obj(vec![("deviceId", me.cloned().unwrap()), ("name", or_undef(my_name.cloned())), ("updatedAt", self.now_jv())]);
                members = merge_members(Some(&Jv::Arr(members)), Some(&Jv::Arr(vec![self_entry])))?;
            }
        }
        self.save_members(&members, scope);
        for m in &members {
            self.sync_member(m, scope)?;
        }
        self.announce(scope, false);
        Ok(())
    }

    /// `removeShoppingMember(deviceId, scope)`: the roster from before hears it.
    pub fn shop_remove_member(&mut self, device: Option<&Jv>, scope: Option<&Jv>, me: Option<&Jv>) -> R<()> {
        let id = Jv::Str(trim_of(device)?);
        if !truthy(Some(&id)) {
            return Ok(());
        }
        let mut members = self.shop_members(scope);
        let Some(idx) = find_by(&members, "deviceId", Some(&id))? else { return Ok(()) };
        if truthy(get(Some(&members[idx]), "removed")?) {
            return Ok(());
        }
        let before = self.shop_recipients(scope, me)?;
        let mut m = members[idx].spread();
        m.set("removed", Jv::Bool(true));
        m.set("updatedAt", self.now_jv());
        members[idx] = Jv::Obj(m);
        self.save_members(&members, scope);
        let gone = members[idx].clone();
        self.sync_member(&gone, scope)?;
        self.effect("shopAnnounceTo", vec![("scope", or_undef(scope.cloned())), ("recipients", Jv::Arr(before))]);
        Ok(())
    }

    /// „Annehmen" of a household's list, after [`Session::shop_received`] took
    /// `payload` in (7077): the list as it stands now goes to the household
    /// once, so the entries I had before reach everybody. Asked by the tap and
    /// by [`Session::shop_received_direct`]. `silent` when I bring no entry it lacks.
    pub fn shop_joined(&mut self, payload: Option<&Jv>, scope: Option<&Jv>) -> R<()> {
        let theirs = match def(payload) {
            Some(p @ Jv::Obj(_)) => get(Some(p), "items")?.cloned(),
            _ => None,
        };
        let theirs = match theirs {
            Some(Jv::Arr(a)) => a,
            _ => Vec::new(),
        };
        let mut brings = false;
        for item in self.shop_items(scope) {
            if truthy(get(Some(&item), "removed")?) {
                continue;
            }
            let id = get(Some(&item), "id")?;
            let mut there = false;
            for t in &theirs {
                there |= matches!(t, Jv::Obj(_)) && same(get(Some(t), "id")?, id);
            }
            brings |= !there;
        }
        self.announce(scope, !brings);
        Ok(())
    }

    /// A household packet the consent gate let in without a tap (a guardian
    /// added their child, 7077): taken in like any other. Only when it takes
    /// me into a household while I had none, the joined list goes out once, as
    /// after a tap. It cannot loop: the sender has a household already.
    /// While I had one, what the packet changed goes on to the members its
    /// sender does not reach ([`Session::shop_pass_on`]).
    pub fn shop_received_direct(&mut self, payload: Option<&Jv>, scope: Option<&Jv>, me: Option<&Jv>) -> R<bool> {
        let before = self.shop_shared(scope, me)?;
        let took = self.shop_take(payload, scope)?;
        if before {
            if took.changed {
                self.shop_pass_on(payload, scope, me, !took.by_hand)?;
            }
        } else if self.shop_shared(scope, me)? {
            self.shop_joined(payload, scope)?;
        }
        Ok(took.changed)
    }

    /// The list as it stands now to my members who are missing in the
    /// sender's roster (7077k) — the sender sends only to its own. Called only
    /// for a packet that changed something here: a merge takes nothing but
    /// newer stamps, so passing on ends even in a ring of contacts.
    fn shop_pass_on(&mut self, payload: Option<&Jv>, scope: Option<&Jv>, me: Option<&Jv>, silent: bool) -> R<()> {
        let Some(Jv::Arr(_)) = get(payload, "members")? else { return Ok(()) };
        let mut reached = Vec::new();
        for m in sanitize_members(get(payload, "members")?)? {
            if !truthy(get(Some(&m), "removed")?) {
                reached.push(or_undef(get(Some(&m), "deviceId")?.cloned()));
            }
        }
        let mut to = self.shop_recipients(scope, me)?;
        to.retain(|id| !reached.iter().any(|r| same_value_zero(r, id)));
        if to.is_empty() {
            return Ok(());
        }
        let mut m = vec![("scope", or_undef(scope.cloned())), ("recipients", Jv::Arr(to))];
        if silent {
            m.push(("silent", Jv::Bool(true)));
        }
        self.effect("shopAnnounceTo", m);
        Ok(())
    }

    /// `buildShoppingPayload(scope)`.
    pub fn shop_payload(&self, scope: Option<&Jv>) -> Jv {
        obj(vec![("items", Jv::Arr(self.shop_items(scope))), ("members", Jv::Arr(self.shop_members(scope)))])
    }

    /// `isShoppingSenderMember(sender, incomingMembers, scope)`.
    pub fn shop_sender_member(&mut self, sender: Option<&Jv>, incoming: Option<&Jv>, scope: Option<&Jv>, me: Option<&Jv>) -> R<bool> {
        if !truthy(sender) {
            return Ok(false);
        }
        let same_account = |s: &mut Session, m: &Jv| -> R<bool> {
            let id = get(Some(m), "deviceId")?.cloned();
            Ok(same(id.as_ref(), sender) || s.clock.proven(&to_str(id.as_ref())))
        };
        for m in self.shop_active(scope)? {
            if same_account(self, &m)? {
                return Ok(true);
            }
        }
        for m in self.shop_members(scope) {
            if truthy(get(Some(&m), "removed")?) && same_account(self, &m)? {
                return Ok(false);
            }
        }
        if self.shop_shared(scope, me)? {
            return Ok(false);
        }
        let mut active = Vec::new();
        for m in array_or_empty(Some(&or_undef_empty(incoming)), "(incomingMembers ?? []).filter")?.iter() {
            if !truthy(get(Some(m), "removed")?) {
                active.push(or_undef(get(Some(m), "deviceId")?.cloned()));
            }
        }
        let has = |v: Option<&Jv>| {
            let v = or_undef(v.cloned());
            active.iter().any(|x| same_value_zero(x, &v))
        };
        Ok(truthy(me) && has(sender) && has(me))
    }

    /// `applyReceivedShoppingList(payload, from, scope)`: whether anything changed.
    pub fn shop_received(&mut self, payload: Option<&Jv>, scope: Option<&Jv>) -> R<bool> {
        Ok(self.shop_take(payload, scope)?.changed)
    }

    fn shop_take(&mut self, payload: Option<&Jv>, scope: Option<&Jv>) -> R<Took> {
        let mut took = Took::default();
        if !truthy(payload) || !matches!(def(payload), Some(Jv::Obj(_)) | Some(Jv::Arr(_))) {
            return Ok(took);
        }
        if let Some(Jv::Arr(_)) = get(payload, "members")? {
            let local = self.shop_members(scope);
            let prev_of = |id: Option<&Jv>| -> R<Option<Jv>> {
                let mut found = None;
                for m in &local {
                    if same_value_zero(&or_undef(get(Some(m), "deviceId")?.cloned()), &or_undef(id.cloned())) {
                        found = Some(m.clone());
                    }
                }
                Ok(found)
            };
            let incoming = Jv::Arr(sanitize_members(get(payload, "members")?)?);
            let mut merged = Vec::new();
            for m in merge_members(Some(&Jv::Arr(local.clone())), Some(&incoming))? {
                let prev = prev_of(get(Some(&m), "deviceId")?)?;
                let revived = prev.as_ref().is_some_and(|p| truthy(get(Some(p), "removed").ok().flatten())) && !truthy(get(Some(&m), "removed")?);
                merged.push(if revived { prev.unwrap() } else { m });
            }
            let mut to_sync = Vec::new();
            for m in &merged {
                match prev_of(get(Some(m), "deviceId")?)? {
                    Some(p) if json(&p) == json(m) => {}
                    _ => to_sync.push(m.clone()),
                }
            }
            if !to_sync.is_empty() {
                self.save_members(&merged, scope);
                for m in &to_sync {
                    self.sync_member(m, scope)?;
                }
                took.changed = true;
            }
        }
        if let Some(Jv::Arr(raws)) = get(payload, "items")?.cloned() {
            let mut items = self.shop_items(scope);
            let mut to_sync = Vec::new();
            for raw in &raws {
                let Some(incoming) = sanitize_item(self, raw)? else { continue };
                let id = get(Some(&incoming), "id")?.cloned();
                let idx = find_by(&items, "id", id.as_ref())?;
                let recipe = get(Some(&incoming), "origin")?.is_some_and(|o| o.is_str("recipe"));
                match idx {
                    None => {
                        if recipe && truthy(get(Some(&incoming), "removed")?) {
                            continue;
                        }
                        let marked = matches!(get(Some(&incoming), "boughtBy")?, Some(Jv::Arr(x)) if !x.is_empty());
                        took.by_hand |= !recipe || marked;
                        items.push(incoming.clone());
                        to_sync.push(incoming);
                    }
                    Some(i) => {
                        let merged = merge_item(Some(&items[i]), Some(&incoming))?;
                        if json(&merged) != json(&items[i]) {
                            let marks = |v: &Jv| -> R<String> { Ok(json(&or_undef_empty(get(Some(v), "boughtBy")?))) };
                            took.by_hand |= !recipe || marks(&merged)? != marks(&items[i])?;
                            items[i] = merged.clone();
                            to_sync.push(merged);
                        }
                    }
                }
            }
            if !to_sync.is_empty() {
                self.save_items(&items, scope)?;
                for it in &to_sync {
                    self.sync_item(it, scope)?;
                }
                took.changed = true;
            }
        }
        Ok(took)
    }

    /// The pots' item side: `applyShoppingItemUpsert(incoming)`.
    pub fn shop_pot_upsert(&mut self, incoming: Option<&Jv>) -> R<bool> {
        let id = match get(incoming, "id")? {
            None | Some(Jv::Null) => Jv::s(""),
            Some(x) => Jv::Str(to_str(Some(x))),
        };
        if !truthy(Some(&id)) {
            return Ok(false);
        }
        let mut all = self.shop_items(None);
        match find_by(&all, "id", Some(&id))? {
            None => all.push(or_undef(incoming.cloned())),
            Some(i) => {
                let merged = merge_item(Some(&all[i]), incoming)?;
                if json(&merged) == json(&all[i]) {
                    return Ok(false);
                }
                all[i] = merged;
            }
        }
        self.save_items(&all, None)?;
        Ok(true)
    }

    /// `applyShoppingItemRemove(id)`.
    pub fn shop_pot_remove(&mut self, id: Option<&Jv>) -> R<bool> {
        let all = self.shop_items(None);
        let mut next = Vec::new();
        for x in &all {
            if !same(get(Some(x), "id")?, id) {
                next.push(x.clone());
            }
        }
        if next.len() == all.len() {
            return Ok(false);
        }
        self.save_items(&next, None)?;
        Ok(true)
    }

    /// An own device's entry of the person's main list, for the native apps
    /// (4476hv; the web's `registerJsonArrayPot` writes the roster and the
    /// pantry itself): an item merged per field, the others newer wins. A
    /// write the store refused is told, unlike the `shop…` actions' own.
    pub fn household_take(&mut self, kind: &str, entry: Option<&Jv>) -> R<bool> {
        let id = get(entry, kind_id(kind))?.cloned();
        if !truthy(entry) || !truthy(id.as_ref()) {
            return Ok(false);
        }
        self.kind_take(kind, &Jv::Null, id.as_ref(), or_undef(entry.cloned()))
    }

    /// The entry an own device removed from the main list.
    pub fn household_drop(&mut self, kind: &str, id: Option<&Jv>) -> R<bool> {
        self.kind_drop(kind, &Jv::Null, id)
    }

    fn kind_take(&mut self, kind: &str, scope: &Jv, id: Option<&Jv>, entry: Jv) -> R<bool> {
        let mut all = self.kind_load(kind, scope);
        match find_by(&all, kind_id(kind), id)? {
            None => all.push(entry),
            Some(i) => {
                let merged = if kind == "item" {
                    merge_item(Some(&all[i]), Some(&entry))?
                } else if newer(get(Some(&entry), "updatedAt")?, get(Some(&all[i]), "updatedAt")?) {
                    entry
                } else {
                    all[i].clone()
                };
                if json(&merged) == json(&all[i]) {
                    return Ok(false);
                }
                all[i] = merged;
            }
        }
        self.kind_save(kind, &all, scope)?;
        Ok(true)
    }

    fn kind_drop(&mut self, kind: &str, scope: &Jv, id: Option<&Jv>) -> R<bool> {
        let all = self.kind_load(kind, scope);
        let mut next = Vec::new();
        for x in &all {
            if !same(get(Some(x), kind_id(kind))?, id) {
                next.push(x.clone());
            }
        }
        if next.len() == all.len() {
            return Ok(false);
        }
        self.kind_save(kind, &next, scope)?;
        Ok(true)
    }

    fn kind_load(&self, kind: &str, scope: &Jv) -> Vec<Jv> {
        let sc = Some(scope);
        match kind {
            "item" => self.shop_items(sc),
            "pantry" => self.shop_pantry(sc),
            _ => self.shop_members(sc),
        }
    }

    fn kind_save(&mut self, kind: &str, list: &[Jv], scope: &Jv) -> R<()> {
        let sc = Some(scope);
        match kind {
            "item" => self.save_items(list, sc)?,
            "pantry" => self.save_pantry(list, sc),
            _ => self.save_members(list, sc),
        }
        Ok(())
    }

    /// `applyIdentityShoppingUpsert(kind, w)`: the tag must name the entry.
    pub fn shop_id_pot_upsert(&mut self, kind: &str, w: Option<&Jv>) -> R<bool> {
        let ident = get(w, "identityId")?.cloned();
        let entry = get(w, "entry")?.cloned();
        if !truthy(w) || !matches!(&ident, Some(Jv::Str(x)) if !x.is_empty()) || !truthy(entry.as_ref()) {
            return Ok(false);
        }
        let ident = ident.unwrap();
        let entry = entry.unwrap();
        let id = get(Some(&entry), kind_id(kind))?.cloned();
        let mut key = to_str(Some(&ident));
        key.push(b'|' as u16);
        key.extend(to_str(id.as_ref()));
        if !truthy(id.as_ref()) || !same(get(w, "key")?, Some(&Jv::Str(key))) {
            return Ok(false);
        }
        self.kind_take(kind, &ident, id.as_ref(), entry)
    }

    /// `applyIdentityShoppingRemove(kind, key)`.
    pub fn shop_id_pot_remove(&mut self, kind: &str, key: Option<&Jv>) -> R<bool> {
        let key = to_str(key);
        let Some(sep) = key.iter().position(|c| *c == b'|' as u16).filter(|p| *p > 0) else { return Ok(false) };
        let scope = Jv::Str(key[..sep].to_vec());
        let id = Jv::Str(key[sep + 1..].to_vec());
        self.kind_drop(kind, &scope, Some(&id))
    }
}

fn kind_id(kind: &str) -> &'static str {
    if kind == "member" { "deviceId" } else { "id" }
}

fn or_undef_empty(v: Option<&Jv>) -> Jv {
    match def(v) {
        None | Some(Jv::Null) => Jv::Arr(Vec::new()),
        Some(x) => x.clone(),
    }
}

/// The question names of this piece.
pub fn query(s: &mut Session, q: &str, g: &dyn Fn(&str) -> Option<Jv>) -> R<Option<Option<Jv>>> {
    Ok(Some(match q {
        "shopMembers" => Some(Jv::Arr(s.shop_members(g("scope").as_ref()))),
        "shopActive" => Some(Jv::Arr(s.shop_active(g("scope").as_ref())?)),
        "shopShared" => Some(Jv::Bool(s.shop_shared(g("scope").as_ref(), g("me").as_ref())?)),
        "shopRecipients" => Some(Jv::Arr(s.shop_recipients(g("scope").as_ref(), g("me").as_ref())?)),
        "shopMergeMembers" => Some(Jv::Arr(merge_members(g("a").as_ref(), g("b").as_ref())?)),
        "shopPayload" => Some(s.shop_payload(g("scope").as_ref())),
        "shopSenderMember" => Some(Jv::Bool(s.shop_sender_member(g("sender").as_ref(), g("members").as_ref(), g("scope").as_ref(), g("me").as_ref())?)),
        _ => return Ok(None),
    }))
}

/// The action names of this piece.
pub fn act(s: &mut Session, q: &str, g: &dyn Fn(&str) -> Option<Jv>) -> R<Option<Written>> {
    let none = || Written { ret: None, refused: None };
    let yes = |b: bool| Written { ret: Some(Jv::Bool(b)), refused: Some(Jv::Bool(false)) };
    let kind = |s: Option<Jv>| String::from_utf16_lossy(&to_str(s.as_ref()));
    Ok(Some(match q {
        "shopAddMember" => {
            s.shop_add_member(g("deviceId").as_ref(), g("wired").as_ref(), g("scope").as_ref(), g("me").as_ref(), g("myName").as_ref())?;
            none()
        }
        "shopRemoveMember" => {
            s.shop_remove_member(g("deviceId").as_ref(), g("scope").as_ref(), g("me").as_ref())?;
            none()
        }
        "shopReceived" => {
            let changed = s.shop_received(g("payload").as_ref(), g("scope").as_ref())?;
            // A refused write changed nothing that stands.
            Written { ret: Some(Jv::Bool(changed)), refused: Some(Jv::Bool(false)) }
        }
        "shopReceivedDirect" => yes(s.shop_received_direct(g("payload").as_ref(), g("scope").as_ref(), g("me").as_ref())?),
        "shopJoined" => {
            s.shop_joined(g("payload").as_ref(), g("scope").as_ref())?;
            none()
        }
        // The page's item pot answered `true` whether or not its save stood.
        "shopPotUpsert" => {
            let b = s.shop_pot_upsert(g("entry").as_ref())?;
            Written { ret: Some(Jv::Bool(b)), refused: Some(Jv::Bool(b)) }
        }
        "shopPotRemove" => {
            let b = s.shop_pot_remove(g("id").as_ref())?;
            Written { ret: Some(Jv::Bool(b)), refused: Some(Jv::Bool(b)) }
        }
        "shopIdPotUpsert" => yes(s.shop_id_pot_upsert(&kind(g("kind")), g("entry").as_ref())?),
        "shopIdPotRemove" => yes(s.shop_id_pot_remove(&kind(g("kind")), g("key").as_ref())?),
        _ => return Ok(None),
    }))
}
