package eu.aregoland.app.ui.day

import androidx.activity.compose.BackHandler
import androidx.annotation.StringRes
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
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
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
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.NumberChoice
import eu.aregoland.app.day.OwnPoints
import eu.aregoland.app.day.PointsLine
import eu.aregoland.app.day.PointsPage
import eu.aregoland.app.day.PointsReward
import eu.aregoland.app.day.PointsRules
import eu.aregoland.app.ui.ActionRow
import eu.aregoland.app.ui.ButtonLabel
import eu.aregoland.app.ui.FieldHint
import eu.aregoland.app.ui.PageBar
import eu.aregoland.app.ui.Segments
import eu.aregoland.app.ui.appFormatLocale
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.help.MenuCard
import eu.aregoland.app.ui.help.PageFrame
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/*
 * „Punkte · Privat" (Vision#124, card 5 5.64, 6791h; the web's `OwnPointsPage`
 * in `PointsPage.tsx`): my points and how they came about, the rewards with
 * their price, how points are counted. „Einlösen" asks in the bar at the
 * bottom and holds at once: nobody confirms it. A tap on a reward opens its
 * page. It opens from the reward card of „Tag" and from „Punkte einstellen"
 * in the settings of the day view. The points of a house are built from the
 * same parts (`ui/house/HousePointsScreen.kt`).
 */

/** Where a new reward's page starts: no stored one has an empty id. */
internal const val NEW_REWARD = ""

/** How many lines of the history stand before „Alle … zeigen". */
private const val LINES_AT_FIRST = 4

@Composable
internal fun AlltagPoints(day: DayView, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit) {
    val stored = rememberStoredSettings(day) { day.points.read() }
    val scroll = rememberScrollState()
    val refusal = rememberRefusal(day)
    // The reward whose page is open, [NEW_REWARD] for a new one; the one „Einlösen" asks for.
    var editing by rememberSaveable { mutableStateOf<String?>(null) }
    var asking by rememberSaveable { mutableStateOf<String?>(null) }
    // Read out: what was redeemed.
    var said by remember { mutableStateOf("") }
    val page = stored.value

    val open = editing
    if (open != null) {
        val reward = page?.rewards?.firstOrNull { it.id == open }
        if (open == NEW_REWARD || reward != null) {
            key(open) { RewardForm(day, reward, day.points::saveReward, day.points::removeReward, onDone = { editing = null }, onMenu = onMenu) }
            return
        }
        // Not read yet, or deleted on another device meanwhile.
        if (page != null) LaunchedEffect(open) { editing = null }
    }

    val asked = page?.rewards?.firstOrNull { it.id == asking }
    val leave = { if (asked != null) asking = null else onBack() }
    BackHandler(onBack = leave)
    val redeemed = asked?.let { label(R.string.points__redeemed, it.name) }.orEmpty()
    PageFrame(
        label(R.string.points__titleOwn), leave, onMenu,
        bottom = {
            if (asked != null) RedeemQuestion(asked, onCancel = { asking = null }) {
                asking = null
                stored.write(refusal, onStored = { said = redeemed }) { day.points.redeem(asked.id) }
            }
        },
    ) { inner ->
        Box(Modifier.fillMaxSize().padding(inner).verticalScroll(scroll), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 512.dp).fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                if (page != null) {
                    MyPointsPart(R.string.points__mineOwn, page)
                    RewardsPart(
                        page, refusal,
                        onAsk = {
                            said = ""
                            refusal.clear()
                            asking = it.id
                        },
                        onOpen = {
                            said = ""
                            refusal.clear()
                            asking = null
                            editing = it
                        },
                    )
                    RulesPart(day, page.rules) { at, how -> stored.write(at) { day.points.rules(how) } }
                }
                Box(Modifier.semantics { liveRegion = LiveRegionMode.Polite }.clearAndSetSemantics { if (said.isNotEmpty()) contentDescription = said }) {}
            }
        }
    }
}

/** A part of the page: its sign and name in the card's head. */
@Composable
internal fun PointsPart(@StringRes title: Int, glyph: Int, content: @Composable () -> Unit) {
    val style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold)
    MenuCard {
        Column(Modifier.fillMaxWidth().padding(12.dp)) {
            SignLine(glyph, 14.sp, style, Aregoland.colors.textMuted, 6.dp, Modifier.padding(bottom = 8.dp)) {
                Text(label(title), Modifier.weight(1f).semantics { heading() }, style = style, color = Aregoland.colors.textMuted)
            }
            content()
        }
    }
}

@Composable
internal fun PartLine() = HorizontalDivider(Modifier.padding(vertical = 12.dp), color = Aregoland.colors.line)

@Composable
internal fun pointsText(n: Int): String = pluralStringResource(R.plurals.reward__points, n, n.toString())

/** What I have and how it came about. */
@Composable
internal fun MyPointsPart(@StringRes title: Int, page: PointsPage) {
    val colors = Aregoland.colors
    val small = MaterialTheme.typography.bodySmall
    PointsPart(title, R.drawable.ic_award) {
        Text(pointsText(page.points), style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold), color = colors.text)
        Small(label(R.string.reward__weekProgress, page.activeDays.toString(), page.rules.goal.value.toString()))
        if (page.setAside > 0) {
            SignLine(R.drawable.ic_clock, 14.sp, small, colors.textMuted, 6.dp, Modifier.padding(top = 4.dp)) {
                Small(pluralStringResource(R.plurals.points__setAside, page.setAside, page.setAside.toString()), Modifier.weight(1f))
            }
        }
        val until = page.expiresOn
        if (until != null && page.points > 0) {
            SignLine(R.drawable.ic_clock, 14.sp, small, colors.textMuted, 6.dp, Modifier.padding(top = 4.dp)) {
                Small(label(R.string.points__expiresOn, dateText(until, "dMMMM", appFormatLocale())), Modifier.weight(1f))
            }
        }
        if (page.lines.isNotEmpty()) {
            PartLine()
            History(page.lines)
        }
    }
}

/** What gave or took points, how many, when. */
@Composable
internal fun History(lines: List<PointsLine>) {
    val colors = Aregoland.colors
    val style = MaterialTheme.typography.bodySmall
    // At a large font the words would be cut to nothing: there a line may wrap.
    val most = if (LocalDensity.current.fontScale > LARGE_FONT) Int.MAX_VALUE else 1
    var all by rememberSaveable { mutableStateOf(false) }
    val list = remember { FocusRequester() }
    var opened by remember { mutableStateOf(false) }
    Column(Modifier.focusRequester(list).focusable(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        (if (all) lines else lines.take(LINES_AT_FIRST)).forEach { l ->
            Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}, horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(lineText(l), Modifier.weight(1f), style = style, color = colors.text, maxLines = most, overflow = TextOverflow.Ellipsis)
                Text(
                    (if (l.points < 0) "−" else "+") + kotlin.math.abs(l.points),
                    style = style.copy(fontWeight = FontWeight.Medium, fontFeatureSettings = "tnum"),
                    color = if (l.points < 0) colors.textMuted else colors.warning,
                )
                Text(dateText(l.day, withOtherYear(l.day, "dMMM"), appFormatLocale()), style = style.copy(fontFeatureSettings = "tnum"), color = colors.textMuted)
            }
        }
    }
    if (!all && lines.size > LINES_AT_FIRST) {
        TextButton(
            onClick = {
                all = true
                opened = true
            },
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
            colors = ButtonDefaults.textButtonColors(contentColor = colors.textMuted),
        ) { ButtonLabel(label(R.string.points__showAll, lines.size.toString())) }
    }
    // The button is gone: the keyboard goes on from the list.
    LaunchedEffect(opened) { if (opened) runCatching { list.requestFocus() } }
}

@Composable
private fun lineText(l: PointsLine): String = when (l.kind) {
    "week" -> label(R.string.points__weekReached)
    "older" -> pluralStringResource(R.plurals.points__older, l.count, l.count.toString())
    "redeemed" -> label(R.string.points__redeemed, l.note.orEmpty())
    "expired" -> label(R.string.points__expired)
    "given", "taken" -> l.note?.takeIf { it.isNotEmpty() } ?: label(R.string.points__byManager)
    else -> l.note?.takeIf { it.isNotEmpty() } ?: label(R.string.points__task)
}

/**
 * The rewards; „Einlösen" only asks ([onAsk]), [onOpen] gets a reward's id or
 * [NEW_REWARD], null = they are not mine to change. [manager] = who confirms a
 * redemption, null = nobody has to.
 */
@Composable
internal fun RewardsPart(page: PointsPage, refusal: Refusal, onAsk: (PointsReward) -> Unit, onOpen: ((String) -> Unit)?, manager: String? = null) {
    PointsPart(R.string.points__rewards, R.drawable.ic_gift) {
        if (page.rewards.isEmpty()) Small(label(R.string.points__noRewards))
        page.rewards.forEachIndexed { i, r ->
            key(r.id) {
                if (i > 0) HorizontalDivider(color = Aregoland.colors.line)
                RewardRow(r, manager, { onAsk(r) }, onOpen?.let { open -> { open(r.id) } })
            }
        }
        RefusalLine(refusal)
        if (onOpen != null) Box(Modifier.padding(top = 8.dp)) { AddRow(label(R.string.points__reward), spoken = label(R.string.points__newReward)) { onOpen(NEW_REWARD) } }
    }
}

@Composable
private fun RewardRow(r: PointsReward, manager: String?, onAsk: () -> Unit, onOpen: (() -> Unit)?) {
    val colors = Aregoland.colors
    val change = label(R.string.points__editAria, r.name)
    val redeem = label(R.string.points__redeemAria, r.name)
    val waits = r.state == "asked"
    val about: @Composable (Modifier) -> Unit = { at ->
        val open = if (onOpen == null) Modifier.semantics(mergeDescendants = true) {} else Modifier.clickable(role = Role.Button, onClickLabel = change, onClick = onOpen)
        Column(at.heightIn(min = 48.dp).then(open), verticalArrangement = Arrangement.Center) {
            Text(r.name, style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium), color = colors.text)
            Small(pointsText(r.price))
            if (waits && manager != null) StateLine(R.drawable.ic_clock, label(R.string.points__waitingFor, manager))
            if (r.state == "declined" && r.declinedOn != null) StateLine(R.drawable.ic_x, label(R.string.points__declinedOn, dateText(r.declinedOn, "dMMMM", appFormatLocale())))
            if (!waits && r.missing > 0) {
                Text(pluralStringResource(R.plurals.points__missing, r.missing, r.missing.toString()), style = MaterialTheme.typography.bodySmall, color = colors.warning)
            }
        }
    }
    val button: @Composable (Modifier) -> Unit = { at ->
        OutlinedButton(onClick = onAsk, enabled = r.missing <= 0, modifier = at.heightIn(min = 48.dp).semantics { contentDescription = redeem }) {
            ButtonLabel(label(R.string.points__redeem))
        }
    }
    // At a large font each takes the whole width; what waits is not redeemed twice.
    if (waits) {
        about(Modifier.fillMaxWidth().padding(vertical = 8.dp))
    } else if (LocalDensity.current.fontScale > LARGE_FONT) {
        Column(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            about(Modifier.fillMaxWidth())
            button(Modifier.fillMaxWidth())
        }
    } else {
        Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            about(Modifier.weight(1f))
            button(Modifier)
        }
    }
}

/** What became of my redemption. */
@Composable
private fun StateLine(glyph: Int, text: String) =
    SignLine(glyph, 14.sp, MaterialTheme.typography.bodySmall, Aregoland.colors.textMuted, 6.dp, Modifier.padding(top = 2.dp)) { Small(text, Modifier.weight(1f)) }

internal val EXPIRES = listOf("never" to R.string.calendar__recurEndNever, "month" to R.string.calendar__recurMonthly, "year" to R.string.calendar__recurYearly)

/**
 * How points are counted; every press holds at once: [onChange] gets the line
 * for its refusal and the change. [above], [below] = who manages the points and
 * deleting them, where they are shared.
 */
@Composable
internal fun RulesPart(
    day: DayView,
    rules: PointsRules,
    above: (@Composable () -> Unit)? = null,
    below: (@Composable () -> Unit)? = null,
    onChange: (Refusal, (PointsRules) -> PointsRules) -> Unit,
) {
    PointsPart(R.string.common__settings, R.drawable.ic_settings) {
        if (above != null) {
            above()
            PartLine()
        }
        NumberRule(day, R.string.points__perTask, rules.task, { "$it" }) { at, n -> onChange(at) { it.copy(task = it.task.copy(value = n)) } }
        PartLine()
        NumberRule(day, R.string.calendarSettings__rewardGoalLabel, rules.goal, { pluralStringResource(R.plurals.calendarSettings__rewardGoalDays, it, it.toString()) }) { at, n ->
            onChange(at) { it.copy(goal = it.goal.copy(value = n)) }
        }
        PartLine()
        NumberRule(day, R.string.calendarSettings__rewardBonusLabel, rules.bonus, { "$it" }) { at, n -> onChange(at) { it.copy(bonus = it.bonus.copy(value = n)) } }
        PartLine()
        val refusal = rememberRefusal(day)
        BlockField(label(R.string.points__expire)) {
            Segments(EXPIRES.map { label(it.second) }, EXPIRES.indexOfFirst { it.first == rules.expire }, least = 48.dp) { i ->
                EXPIRES[i].first.let { how -> if (how != rules.expire) onChange(refusal) { it.copy(expire = how) } }
            }
        }
        RefusalLine(refusal)
        if (below != null) {
            PartLine()
            below()
        }
    }
}

@Composable
private fun NumberRule(day: DayView, @StringRes name: Int, of: NumberChoice, word: @Composable (Int) -> String, onPick: (Refusal, Int) -> Unit) {
    val refusal = rememberRefusal(day)
    BlockField(label(name)) { NumberSegments(of, word) { n -> onPick(refusal, n) } }
    RefusalLine(refusal)
}

/** The bar that asks before a reward is redeemed; it answers a press further up, so the focus goes to it. */
@Composable
internal fun RedeemQuestion(reward: PointsReward, onCancel: () -> Unit, onRedeem: () -> Unit) {
    val colors = Aregoland.colors
    val safe = remember { FocusRequester() }
    val full = Modifier.fillMaxWidth().heightIn(min = 48.dp)
    PageBar {
        Column(Modifier.widthIn(max = 512.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                pluralStringResource(R.plurals.points__ask, reward.price, reward.name, reward.price.toString()),
                Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Bold),
                color = colors.text,
            )
            Button(onClick = onCancel, modifier = full.focusRequester(safe), colors = ButtonDefaults.buttonColors(containerColor = colors.surface2, contentColor = colors.text)) {
                ButtonLabel(label(R.string.common__cancel))
            }
            Button(onClick = onRedeem, modifier = full) { ButtonLabel(label(R.string.points__redeem), fontWeight = FontWeight.Bold) }
        }
    }
    LaunchedEffect(reward.id) { runCatching { safe.requestFocus() } }
}

/** A new reward ([reward] null) or one that stands: its name, its price, „Löschen". [save] and [remove] throw when refused. */
@Composable
internal fun RewardForm(day: DayView, reward: PointsReward?, save: (String?, String, Int) -> Unit, remove: (String) -> Unit, onDone: () -> Unit, onMenu: (MenuEntry) -> Unit) {
    val colors = Aregoland.colors
    val scope = rememberCoroutineScope()
    val refusal = rememberRefusal(day)
    var name by rememberSaveable { mutableStateOf(reward?.name.orEmpty()) }
    var price by rememberSaveable { mutableStateOf(reward?.price?.toString().orEmpty()) }
    var deleting by rememberSaveable { mutableStateOf(false) }
    var writing by remember { mutableStateOf(false) }
    val cost = price.toIntOrNull()?.takeIf { it in 1..OwnPoints.PRICE_MAX }
    val ready = name.isNotBlank() && cost != null

    fun ask(open: Boolean) {
        deleting = open
        refusal.clear()
    }
    fun write(change: () -> Unit) {
        if (writing) return
        writing = true
        refusal.clear()
        scope.launch {
            if (withContext(Dispatchers.Default) { runCatching(change) }.isSuccess) return@launch onDone()
            writing = false
            refusal.tell(day)
        }
    }
    fun keep() {
        val said = name.trim()
        if (said.isNotEmpty() && cost != null) write { save(reward?.id, said, cost) }
    }
    val leave = { if (deleting) ask(false) else onDone() }
    BackHandler(onBack = leave)

    PageFrame(
        label(if (reward == null) R.string.points__newReward else R.string.points__reward), leave, onMenu,
        bottom = {
            PageBar {
                Column(Modifier.widthIn(max = 512.dp).fillMaxWidth()) {
                    if (deleting && reward != null) {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            PageDeleteQuestion(
                                question = label(R.string.points__deleteTitle, reward.name),
                                final = label(R.string.common__confirmSureBody),
                                refusal = refusal,
                                onCancel = { ask(false) },
                                onConfirm = { write { remove(reward.id) } },
                            )
                        }
                    } else {
                        ActionRow {
                            if (reward != null) {
                                OutlinedButton(
                                    onClick = { ask(true) },
                                    modifier = Modifier.heightIn(min = 48.dp),
                                    colors = ButtonDefaults.outlinedButtonColors(contentColor = colors.danger),
                                ) {
                                    Glyph(R.drawable.ic_trash_2, null, tint = colors.danger, size = 16.dp)
                                    ButtonLabel(label(R.string.common__delete), afterGlyph = 4.dp)
                                }
                            }
                            Button(onClick = ::keep, enabled = ready, modifier = Modifier.heightIn(min = 48.dp)) {
                                ButtonLabel(label(R.string.common__save), fontWeight = FontWeight.Bold)
                            }
                        }
                        RefusalLine(refusal)
                    }
                }
            }
        },
    ) { inner ->
        Box(Modifier.fillMaxSize().padding(inner).verticalScroll(rememberScrollState()), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 512.dp).fillMaxWidth().padding(16.dp)) {
                PointsPart(R.string.points__reward, R.drawable.ic_gift) {
                    OutlinedTextField(
                        value = name,
                        // A longer text than fits is not taken: nothing is cut without a word.
                        onValueChange = { if (it.length <= OwnPoints.NAME_MAX) name = it },
                        label = { Text(label(R.string.points__name)) },
                        placeholder = { FieldHint(label(R.string.points__namePlaceholder)) },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Next),
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        value = price,
                        onValueChange = { t -> price = t.filter { it in '0'..'9' }.take(PRICE_DIGITS) },
                        label = { Text(label(R.string.points__price)) },
                        placeholder = { FieldHint("20") },
                        suffix = { Text(label(R.string.spaces__roomTasks__fieldRewardSuffix)) },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
                        keyboardActions = KeyboardActions(onDone = { keep() }),
                        modifier = Modifier.fillMaxWidth().padding(top = 12.dp),
                    )
                }
            }
        }
    }
}

private const val PRICE_DIGITS = 4
