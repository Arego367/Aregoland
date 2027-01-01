package eu.aregoland.app.ui.house

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.PointsRules
import eu.aregoland.app.house.HousePoints
import eu.aregoland.app.house.HousePointsPage
import eu.aregoland.app.house.HousePointsView
import eu.aregoland.app.house.PointsMember
import eu.aregoland.app.house.PointsPerson
import eu.aregoland.app.house.PointsPlace
import eu.aregoland.app.house.PointsRequest
import eu.aregoland.app.ui.ActionRow
import eu.aregoland.app.ui.ButtonLabel
import eu.aregoland.app.ui.FieldHint
import eu.aregoland.app.ui.NoticeBox
import eu.aregoland.app.ui.NoticeKind
import eu.aregoland.app.ui.PageBar
import eu.aregoland.app.ui.Segments
import eu.aregoland.app.ui.appFormatLocale
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.day.BlockField
import eu.aregoland.app.ui.day.EXPIRES
import eu.aregoland.app.ui.day.History
import eu.aregoland.app.ui.day.LARGE_FONT
import eu.aregoland.app.ui.day.MyPointsPart
import eu.aregoland.app.ui.day.NEW_REWARD
import eu.aregoland.app.ui.day.PageDeleteQuestion
import eu.aregoland.app.ui.day.PartLine
import eu.aregoland.app.ui.day.PointsPart
import eu.aregoland.app.ui.day.RedeemQuestion
import eu.aregoland.app.ui.day.Refusal
import eu.aregoland.app.ui.day.RefusalLine
import eu.aregoland.app.ui.day.RewardForm
import eu.aregoland.app.ui.day.RewardsPart
import eu.aregoland.app.ui.day.RulesPart
import eu.aregoland.app.ui.day.Small
import eu.aregoland.app.ui.day.dateText
import eu.aregoland.app.ui.day.pointsText
import eu.aregoland.app.ui.day.rememberRefusal
import eu.aregoland.app.ui.day.rememberStoredSettings
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.help.PageFrame
import eu.aregoland.app.ui.theme.Aregoland

/*
 * „Punkte · <house>" (Vision#124, card 6 6.142, 6791bd; the web's
 * `SharedPointsPage`): what waits for the manager, my own points, the rewards,
 * the ranking and how points are counted. The ranking shows what everybody
 * collected; what somebody redeemed or has left stands on nobody else's page.
 * Not set up yet, the page sets them up; whoever does becomes the manager.
 */

/** What was read; [view] null = nothing here for me (any more). */
private class Held(val view: HousePointsView?)

/** From one more than this the ranking opens with the first five and me. */
private const val RANKED_AT_ONCE = 6
private const val GIVE_DIGITS = 4
private const val NOTE_MAX = 200

/** [nameOf] = how a member of the house is called; [name] = the house. */
@Composable
internal fun HousePointsScreen(
    points: HousePoints,
    nameOf: () -> (String) -> String,
    day: DayView,
    house: String,
    name: String,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
) {
    val stored = rememberStoredSettings(day, house) { Held(points.read(house, nameOf())) }
    val scroll = rememberScrollState()
    val asks = rememberRefusal(day)
    val rewards = rememberRefusal(day)
    val change = rememberRefusal(day)
    // The reward whose page is open ([NEW_REWARD] for a new one), the member whose page is, the reward „Einlösen" asks for.
    var editing by rememberSaveable { mutableStateOf<String?>(null) }
    var person by rememberSaveable { mutableStateOf<String?>(null) }
    var asking by rememberSaveable { mutableStateOf<String?>(null) }
    var deleting by rememberSaveable { mutableStateOf(false) }
    // Read out: what a press did.
    var said by remember { mutableStateOf("") }
    val body = remember { FocusRequester() }
    // Grows when the pressed button went with what it did.
    var went by remember { mutableIntStateOf(0) }
    LaunchedEffect(went) { if (went > 0) runCatching { body.requestFocus() } }

    val held = stored.value
    val view = held?.view
    val page = view?.page
    val manages = page?.manages == true
    // A guest now, or the house closed: nothing here for me.
    if (held != null && view == null) LaunchedEffect(Unit) { onBack() }
    // Somebody else manages now: what only the manager opens closes.
    LaunchedEffect(held != null && !manages) {
        if (held != null && !manages) {
            editing = null
            person = null
            deleting = false
        }
    }

    val open = editing
    if (open != null && manages) {
        val reward = page?.mine?.rewards?.firstOrNull { it.id == open }
        if (open == NEW_REWARD || reward != null) {
            key(open) {
                RewardForm(
                    day, reward,
                    save = { id, called, price -> points.saveReward(house, id, called, price) },
                    remove = { points.removeReward(house, it) },
                    onDone = { editing = null },
                    onMenu = onMenu,
                )
            }
            return
        }
        // Deleted on another device meanwhile.
        LaunchedEffect(open) { editing = null }
    }
    val member = page?.ranking?.firstOrNull { it.who.id == person }?.who
    if (member != null && manages) {
        key(member.id) { PersonScreen(points, day, house, member, onDone = { person = null }, onMenu = onMenu) }
        return
    }

    val asked = page?.mine?.rewards?.firstOrNull { it.id == asking }
    val leave = { if (asked != null) asking = null else if (deleting) deleting = false else onBack() }
    BackHandler(onBack = leave)
    val waiting = label(R.string.points__waitingFor, page?.manager?.name.orEmpty())
    val redeemed = asked?.let { label(R.string.points__redeemed, it.name) }.orEmpty()
    fun clear() {
        said = ""
        asking = null
        deleting = false
        listOf(asks, rewards, change).forEach(Refusal::clear)
    }

    // What setting them up begins with, and what was picked of it.
    var task by rememberSaveable { mutableStateOf<Int?>(null) }
    var goal by rememberSaveable { mutableStateOf<Int?>(null) }
    var bonus by rememberSaveable { mutableStateOf<Int?>(null) }
    var expire by rememberSaveable { mutableStateOf<String?>(null) }
    val draft = view?.start?.takeIf { page == null }?.let { s ->
        PointsRules(s.task.copy(value = task ?: s.task.value), s.goal.copy(value = goal ?: s.goal.value), s.bonus.copy(value = bonus ?: s.bonus.value), expire ?: s.expire)
    }

    PageFrame(
        label(R.string.kreis__areaPageTitle, label(R.string.kreis__areaPoints), name), leave, onMenu,
        bottom = {
            if (asked != null) {
                RedeemQuestion(asked, onCancel = { asking = null }) {
                    asking = null
                    var waits = false
                    stored.write(rewards, onStored = {
                        said = if (waits) waiting else redeemed
                        if (waits) went++
                    }) { waits = points.redeem(house, asked.id) }
                }
            } else if (deleting) {
                PageBar {
                    Column(Modifier.widthIn(max = 512.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        PageDeleteQuestion(
                            question = label(R.string.points__deleteAll),
                            final = label(R.string.points__deleteGoneHouse),
                            refusal = change,
                            onCancel = { clear() },
                            onConfirm = { stored.write(change, onStored = onBack) { points.end(house) } },
                        )
                    }
                }
            } else if (draft != null) {
                PageBar {
                    Column(Modifier.widthIn(max = 512.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        NoticeBox(NoticeKind.INFO, label(R.string.points__youManage))
                        Button(onClick = { stored.write(change, onStored = { went++ }) { points.create(house, draft) } }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                            ButtonLabel(label(R.string.points__setUp), fontWeight = FontWeight.Bold)
                        }
                        RefusalLine(change)
                    }
                }
            }
        },
    ) { inner ->
        Box(Modifier.fillMaxSize().padding(inner).verticalScroll(scroll), contentAlignment = Alignment.TopCenter) {
            Column(
                Modifier.widthIn(max = 512.dp).fillMaxWidth().focusRequester(body).focusable().padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                if (view != null && page != null) {
                    if (page.gaveWay != null) GaveWay(page.gaveWay, page.gaveWayManages, change) { stored.write(change, onStored = { went++ }) { points.seen(house) } }
                    if (page.requests.isNotEmpty()) {
                        RequestsPart(page.requests, asks) { r, yes, done ->
                            clear()
                            stored.write(asks, onStored = {
                                said = done
                                went++
                            }) { points.decide(house, r.id, yes) }
                        }
                    }
                    MyPointsPart(R.string.points__mineHouse, page.mine)
                    RewardsPart(
                        page.mine, rewards,
                        onAsk = {
                            clear()
                            asking = it.id
                        },
                        onOpen = if (!manages) null else ({
                            clear()
                            editing = it
                        }),
                        manager = page.manager.name,
                    )
                    RankingPart(page.ranking, view.me.id, onOpen = if (!manages) null else ({
                        clear()
                        person = it
                    }))
                    if (manages) {
                        RulesPart(
                            day, page.mine.rules,
                            above = { Fact(label(R.string.points__manager), label(R.string.day__peopleSelfRow, view.me.name)) },
                            below = {
                                OutlinedButton(
                                    onClick = {
                                        clear()
                                        deleting = true
                                    },
                                    modifier = Modifier.heightIn(min = 48.dp),
                                ) {
                                    Glyph(R.drawable.ic_trash_2, null, size = 16.dp)
                                    ButtonLabel(label(R.string.points__delete), afterGlyph = 4.dp)
                                }
                            },
                        ) { at, how -> stored.write(at) { points.rules(house, how) } }
                    } else {
                        CountingPart(page)
                    }
                } else if (draft != null) {
                    RulesPart(day, draft) { _, how ->
                        val now = how(draft)
                        task = now.task.value
                        goal = now.goal.value
                        bonus = now.bonus.value
                        expire = now.expire
                    }
                }
                Box(Modifier.semantics { liveRegion = LiveRegionMode.Polite }.clearAndSetSemantics { if (said.isNotEmpty()) contentDescription = said }) {}
            }
        }
    }
}

/** My own points gave way to the ones [who] had set up before; it stands until I have read it. */
@Composable
private fun GaveWay(who: PointsMember, manages: Boolean, refusal: Refusal, onRead: () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        NoticeBox(NoticeKind.HINT, label(if (manages) R.string.points__gaveWay else R.string.points__gaveWayOnly, who.name)) {
            OutlinedButton(onClick = onRead, modifier = Modifier.padding(top = 8.dp).heightIn(min = 48.dp)) { ButtonLabel(label(R.string.points__gaveWayOk)) }
        }
        RefusalLine(refusal)
    }
}

/** What waits for my yes or no; [onDecide] gets what is read out then. */
@Composable
private fun RequestsPart(requests: List<PointsRequest>, refusal: Refusal, onDecide: (PointsRequest, Boolean, String) -> Unit) {
    val colors = Aregoland.colors
    val today = dateText(DayView.today(), "dMMMM", appFormatLocale())
    PointsPart(R.string.points__waiting, R.drawable.ic_bell) {
        requests.forEachIndexed { i, r ->
            key(r.id) {
                if (i > 0) PartLine()
                val confirm = label(R.string.points__confirmAria, r.reward, r.who.name)
                val decline = label(R.string.points__declineAria, r.reward, r.who.name)
                val redeemed = label(R.string.points__redeemed, r.reward)
                val declined = "${r.reward}: ${label(R.string.points__declinedOn, today)}"
                Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}, horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    MemberSign(r.who.name)
                    Column(Modifier.weight(1f)) {
                        Text(r.reward, style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium), color = colors.text)
                        Small("${r.who.name} · ${pointsText(r.price)}")
                    }
                }
                ActionRow(Modifier.padding(top = 8.dp)) {
                    Button(onClick = { onDecide(r, true, redeemed) }, modifier = Modifier.heightIn(min = 48.dp).semantics { contentDescription = confirm }) {
                        ButtonLabel(label(R.string.common__confirm))
                    }
                    OutlinedButton(onClick = { onDecide(r, false, declined) }, modifier = Modifier.heightIn(min = 48.dp).semantics { contentDescription = decline }) {
                        ButtonLabel(label(R.string.common__reject))
                    }
                }
            }
        }
        RefusalLine(refusal)
    }
}

/** Who collected how much; [onOpen] = the manager's way to a member. */
@Composable
private fun RankingPart(ranking: List<PointsPlace>, me: String, onOpen: ((String) -> Unit)?) {
    val colors = Aregoland.colors
    var all by rememberSaveable { mutableStateOf(false) }
    var opened by remember { mutableStateOf(false) }
    val list = remember { FocusRequester() }
    val short = !all && ranking.size > RANKED_AT_ONCE
    PointsPart(R.string.points__rankingHouse, R.drawable.ic_trophy) {
        Column(Modifier.focusRequester(list).focusable()) {
            (if (short) ranking.filter { it.place < RANKED_AT_ONCE || it.who.id == me } else ranking).forEach { r ->
                key(r.who.id) { PlaceRow(r, r.who.id == me, onOpen) }
            }
        }
        if (short) {
            TextButton(
                onClick = {
                    all = true
                    opened = true
                },
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                colors = ButtonDefaults.textButtonColors(contentColor = colors.textMuted),
            ) { ButtonLabel(label(R.string.points__showAllMembers, ranking.size.toString())) }
        }
        LaunchedEffect(opened) { if (opened) runCatching { list.requestFocus() } }
    }
}

@Composable
private fun PlaceRow(r: PointsPlace, mine: Boolean, onOpen: ((String) -> Unit)?) {
    val colors = Aregoland.colors
    val strong = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Bold, fontFeatureSettings = "tnum")
    val name = if (mine) label(R.string.day__peopleSelfRow, r.who.name) else r.who.name
    val row = if (onOpen == null) Modifier.semantics(mergeDescendants = true) {} else Modifier.clickable(role = Role.Button) { onOpen(r.who.id) }
    // At a large font the points stand below the name.
    val large = LocalDensity.current.fontScale > LARGE_FONT
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).then(row).padding(vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text("${r.place}.", Modifier.widthIn(min = 24.dp), style = strong, color = colors.textMuted)
        MemberSign(r.who.name)
        Column(Modifier.weight(1f)) {
            Text(name, style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium), color = colors.text)
            if (large) Text(pointsText(r.points), style = strong, color = colors.text)
        }
        if (!large) Text(pointsText(r.points), style = strong, color = colors.text)
        if (onOpen != null) Glyph(R.drawable.ic_chevron_right, null, tint = colors.textMuted, size = 16.dp, modifier = Modifier.mirrorInRtl())
    }
}

/** What a member reads instead of the settings. */
@Composable
private fun CountingPart(page: HousePointsPage) {
    val rules = page.mine.rules
    PointsPart(R.string.points__counting, R.drawable.ic_settings) {
        Fact(label(R.string.points__manager), page.manager.name)
        Fact(label(R.string.points__eachTask), pointsText(rules.task.value))
        Fact(label(R.string.calendarSettings__rewardGoalLabel), rules.goal.value.let { pluralStringResource(R.plurals.calendarSettings__rewardGoalDays, it, it.toString()) })
        Fact(label(R.string.points__weekBonus), pointsText(rules.bonus.value))
        Fact(label(R.string.points__expire), label((EXPIRES.firstOrNull { it.first == rules.expire } ?: EXPIRES.first()).second))
    }
}

/** A name and its value beside it; at a large font below it. */
@Composable
private fun Fact(name: String, value: String) {
    val colors = Aregoland.colors
    val style = MaterialTheme.typography.bodyMedium
    val strong = style.copy(fontWeight = FontWeight.Medium)
    if (LocalDensity.current.fontScale > LARGE_FONT) {
        Column(Modifier.fillMaxWidth().padding(vertical = 4.dp).semantics(mergeDescendants = true) {}) {
            Text(name, style = style, color = colors.textMuted)
            Text(value, style = strong, color = colors.text)
        }
    } else {
        Row(Modifier.fillMaxWidth().heightIn(min = 32.dp).semantics(mergeDescendants = true) {}, horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(name, Modifier.weight(1f), style = style, color = colors.textMuted)
            Text(value, Modifier.weight(1f), style = strong, color = colors.text, textAlign = TextAlign.End)
        }
    }
}

/** The manager's page of one member: what they collected, and giving or taking points. */
@Composable
private fun PersonScreen(points: HousePoints, day: DayView, house: String, member: PointsMember, onDone: () -> Unit, onMenu: (MenuEntry) -> Unit) {
    val colors = Aregoland.colors
    val stored = rememberStoredSettings(day, house, member.id) { HeldPerson(points.person(house, member.id)) }
    val refusal = rememberRefusal(day)
    var give by rememberSaveable { mutableStateOf(true) }
    var many by rememberSaveable { mutableStateOf("") }
    var note by rememberSaveable { mutableStateOf("") }
    val held = stored.value
    val state = held?.state
    // Handed over or deleted meanwhile: this page is the manager's alone.
    if (held != null && state == null) LaunchedEffect(Unit) { onDone() }
    val count = many.toIntOrNull()?.takeIf { it > 0 }
    val tooMany = !give && count != null && state != null && count > state.collected
    val ready = state != null && count != null && note.isNotBlank() && !tooMany
    fun go() {
        if (!ready || count == null) return
        val why = note.trim()
        stored.write(refusal, onStored = onDone) { points.give(house, member.id, if (give) count else -count, why) }
    }
    BackHandler(onBack = onDone)
    PageFrame(
        member.name, onDone, onMenu,
        bottom = {
            PageBar {
                Column(Modifier.widthIn(max = 512.dp).fillMaxWidth()) {
                    Button(onClick = ::go, enabled = ready, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                        ButtonLabel(
                            when {
                                count == null -> label(if (give) R.string.points__giveNone else R.string.points__takeNone)
                                else -> pluralStringResource(if (give) R.plurals.points__give else R.plurals.points__take, count, count.toString())
                            },
                            fontWeight = FontWeight.Bold,
                        )
                    }
                    RefusalLine(refusal)
                }
            }
        },
    ) { inner ->
        Box(Modifier.fillMaxSize().padding(inner).verticalScroll(rememberScrollState()), contentAlignment = Alignment.TopCenter) {
            if (state == null) return@Box
            Column(Modifier.widthIn(max = 512.dp).fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                PointsPart(R.string.points__inHouse, R.drawable.ic_award) {
                    Text(pointsText(state.collected), style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold), color = colors.text)
                    Small(label(R.string.points__collected))
                    if (state.lines.isNotEmpty()) {
                        PartLine()
                        History(state.lines)
                    }
                }
                PointsPart(R.string.points__giveOrTake, R.drawable.ic_diff) {
                    BlockField(label(R.string.points__way)) {
                        Segments(listOf(label(R.string.points__wayGive), label(R.string.points__wayTake)), if (give) 0 else 1, least = 48.dp) {
                            give = it == 0
                            refusal.clear()
                        }
                    }
                    OutlinedTextField(
                        value = many,
                        onValueChange = { t ->
                            many = t.filter { it in '0'..'9' }.take(GIVE_DIGITS)
                            refusal.clear()
                        },
                        label = { Text(label(R.string.points__howMany)) },
                        suffix = { Text(label(R.string.spaces__roomTasks__fieldRewardSuffix)) },
                        isError = tooMany,
                        supportingText = if (!tooMany) null else ({
                            Text(
                                pluralStringResource(R.plurals.points__onlyCollected, state.collected, member.name, state.collected.toString()),
                                Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                            )
                        }),
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Next),
                        modifier = Modifier.fillMaxWidth().padding(top = 12.dp),
                    )
                    OutlinedTextField(
                        value = note,
                        // A longer text than fits is not taken: nothing is cut without a word.
                        onValueChange = {
                            if (it.length <= NOTE_MAX) note = it
                            refusal.clear()
                        },
                        label = { Text(label(R.string.points__whatFor)) },
                        placeholder = { FieldHint(label(R.string.points__whatForPlaceholder)) },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
                        keyboardActions = KeyboardActions(onDone = { go() }),
                        modifier = Modifier.fillMaxWidth().padding(top = 12.dp),
                    )
                }
            }
        }
    }
}

private class HeldPerson(val state: PointsPerson?)
