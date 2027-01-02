package eu.aregoland.app

import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Bundle
import android.util.Log
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.compose.runtime.setValue
import eu.aregoland.app.account.DeviceKeys
import eu.aregoland.app.account.GuardianRelay
import eu.aregoland.app.account.ChildGrant
import eu.aregoland.app.account.GuardianReceipts
import eu.aregoland.app.account.GuardianRelaySend
import eu.aregoland.app.account.HeldCalendarInvites
import eu.aregoland.app.account.OwnSession
import eu.aregoland.app.account.ChildRevoke
import eu.aregoland.app.account.ChildSettings
import eu.aregoland.app.account.ChildPulls
import eu.aregoland.app.account.ChildGuardianState
import eu.aregoland.app.account.ChildStatus
import eu.aregoland.app.account.DeviceSealKey
import eu.aregoland.app.account.ServerFrames
import eu.aregoland.app.people.MyCode
import eu.aregoland.app.people.NameFacts
import eu.aregoland.app.people.OwnContactCode
import eu.aregoland.app.account.FirstRunState
import eu.aregoland.app.account.AddDevice
import eu.aregoland.app.account.JoinDoor
import eu.aregoland.app.account.OwnAccount
import eu.aregoland.app.account.OwnLevel
import eu.aregoland.app.core.CoreHost
import eu.aregoland.app.core.CoreSession
import eu.aregoland.app.dashboard.DashboardTiles
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.HouseholdList
import eu.aregoland.app.help.KeptReports
import eu.aregoland.app.help.Diagnostics
import eu.aregoland.app.help.NetProbe
import eu.aregoland.app.help.PublicWishes
import eu.aregoland.app.help.Manual
import eu.aregoland.app.help.ReportKeep
import eu.aregoland.app.help.ReportProof
import eu.aregoland.app.help.ReportSettings
import eu.aregoland.app.help.ReportsLock
import eu.aregoland.app.help.SecurityStatus
import eu.aregoland.app.help.SupportTickets
import eu.aregoland.app.house.HouseList
import eu.aregoland.app.live.IceServers
import eu.aregoland.app.live.LineInbox
import eu.aregoland.app.live.CalendarOutbox
import eu.aregoland.app.live.CalendarInbox
import eu.aregoland.app.live.FamilyRoundInbox
import eu.aregoland.app.live.HousePointsInbox
import eu.aregoland.app.live.HousePointsOutbox
import eu.aregoland.app.live.HouseTaskInbox
import eu.aregoland.app.live.HouseTaskOutbox
import eu.aregoland.app.live.ShoppingInbox
import eu.aregoland.app.live.ShoppingOutbox
import eu.aregoland.app.live.TaskInbox
import eu.aregoland.app.live.TaskOutbox
import eu.aregoland.app.live.LineOutbox
import eu.aregoland.app.live.LineRoster
import eu.aregoland.app.live.LineWake
import eu.aregoland.app.live.NestLine
import eu.aregoland.app.live.OwnDeviceLine
import eu.aregoland.app.live.SyncEngine
import eu.aregoland.app.live.SyncPots
import eu.aregoland.app.account.RestoreQuestion
import eu.aregoland.app.live.OwnNestLine
import eu.aregoland.app.live.LineTransfers
import eu.aregoland.app.live.NestMailRoute
import eu.aregoland.app.live.LineSelf
import eu.aregoland.app.live.PairLineHost
import eu.aregoland.app.live.PairRooms
import eu.aregoland.app.nest.NestCarryIn
import eu.aregoland.app.nest.OwnNest
import eu.aregoland.app.nest.OwnNestMail
import eu.aregoland.app.nest.RelayMailbox
import eu.aregoland.app.nest.OwnNestRest
import eu.aregoland.app.live.PeerLinks
import eu.aregoland.app.people.ContactBans
import eu.aregoland.app.people.PairingReceive
import eu.aregoland.app.people.RequestPolicy
import eu.aregoland.app.people.RequestReceive
import eu.aregoland.app.people.PairingSend
import eu.aregoland.app.people.PeopleList
import eu.aregoland.app.people.ReportSend
import eu.aregoland.app.people.RequestAnswer
import eu.aregoland.app.people.ScanClassify
import eu.aregoland.app.people.ShareConsent
import eu.aregoland.app.people.SharedIn
import eu.aregoland.app.people.ShareNotices
import eu.aregoland.app.people.ShareReceive
import eu.aregoland.app.people.RequestSend
import eu.aregoland.app.people.ShortCodeRedeem
import eu.aregoland.app.settings.AppLanguage
import eu.aregoland.app.settings.AppSettings
import eu.aregoland.app.settings.SettingsFacts
import eu.aregoland.app.system.HardwareKeyStore
import eu.aregoland.app.ui.onboarding.DeviceHoldNotice
import eu.aregoland.app.ui.onboarding.FirstRun
import eu.aregoland.app.ui.onboarding.JoinScreen
import eu.aregoland.app.ui.onboarding.LevelStep
import eu.aregoland.core.AppCore
import eu.aregoland.core.PeerOlm
import eu.aregoland.core.ServerLine
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import eu.aregoland.app.system.RootDetector
import eu.aregoland.app.ui.dashboard.AppHome
import eu.aregoland.app.ui.start.StartScreen
import eu.aregoland.app.ui.theme.AregolandTheme

/**
 * The one activity (card 0 App Module.md 0.135).
 *
 * A rooted phone runs Aregoland only in the browser (RootDetector, the Tauri
 * app's rule): a short notice, app.aregoland.eu in the browser, the activity
 * ends — before the core is opened, so nothing of the account is read there.
 * Otherwise the core opens (CoreSession, 4076b) under the start screen
 * (4076c); once it is open, the first run (card 2 2.4.13a, cover 4476ar)
 * stands until the onboarding marker is kept, then the start page (card 3,
 * cover 4477g) with the places it opens.
 */
class MainActivity : ComponentActivity() {
    /** 6417: the language card 0 stores, over the system's ([AppLanguage]). */
    override fun attachBaseContext(newBase: Context) {
        super.attachBaseContext(newBase)
        AppLanguage.override(newBase)?.let(::applyOverrideConfiguration)
    }

    /** 4478ei: a house invitation out of a tapped link, until its page opened; it waits through the first run (3312r). */
    private var invite by mutableStateOf<String?>(null)

    /** 7428d: what another app shared, until it was sent or cancelled; it waits through the first run as well. */
    private var shared by mutableStateOf<SharedIn?>(null)

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        intent.getStringExtra(LinkActivity.INVITE)?.let { invite = it }
        SharedIn.handed(this, intent)?.let { shared = it }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        invite?.let { outState.putString(LinkActivity.INVITE, it) }
        shared?.into(outState)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Read once: a recreated activity, or one opened again from the recent apps, still carries the old intent.
        invite = when {
            savedInstanceState != null -> savedInstanceState.getString(LinkActivity.INVITE)
            intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0 -> null
            else -> intent.getStringExtra(LinkActivity.INVITE)
        }
        shared = when {
            savedInstanceState != null -> SharedIn.kept(this, savedInstanceState)
            intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0 -> null
            else -> SharedIn.handed(this, intent)
        }
        if (RootDetector.rooted) {
            leaveForBrowser()
            return
        }
        CoreSession.start(this)
        enableEdgeToEdge()
        setContent {
            AregolandTheme {
                // 4477yl: every page ends above the keyboard here, in one place; a page's own `imePadding` then adds nothing.
                Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).imePadding(), propagateMinConstraints = true) {
                    StartScreen(
                        state = CoreSession.state,
                        onRetry = { CoreSession.retry(this@MainActivity) },
                        onWipe = { CoreSession.wipe(this@MainActivity) },
                    ) {
                        (CoreSession.state as? CoreHost.CoreStart.Open)?.let { AppEntry(it.core, CoreSession.world(this@MainActivity)) }
                    }
                }
            }
        }
    }

    /**
     * The first run while the onboarding marker is not kept (read once when the
     * core is open), then the start page (AppHome). Door A and the level step talk to the
     * world's server through the core's line, signed by the hardware key.
     */
    @Composable
    private fun AppEntry(core: AppCore, world: CoreHost.World) {
        val firstRun = remember(core) { FirstRunState(core) }
        var done by remember(core) { mutableStateOf(firstRun.onboardingDone()) }
        val keys = remember(core) { DeviceKeys(core, world, HardwareKeyStore) }
        val line = remember(core) { ServerLine.open(world.server) }
        // 6417: the stored language once the core is open (a recreate when it differs from the shown one).
        LaunchedEffect(core) {
            val wanted = withContext(Dispatchers.IO) { AppLanguage.stored(core) }
            AppLanguage.settle(this@MainActivity, wanted)
        }
        if (done) {
            val context = LocalContext.current
            // The server mirror of a block (4477aw): remembered wishes go again a little after start, as the web's.
            val bans = remember(core) { ContactBans(core, keys, line) }
            // 6331: the device's seal key; its certificate rides the login, the pairing code and every pairing (6805).
            val seal = remember(core) { DeviceSealKey(core, HardwareKeyStore) }
            // The pairings back to accepted requests (4477ba): waiting ones go again at every sign-in of the line, on a schedule and when the target is there (4477aaq).
            val pairing = remember(core) {
                PairingSend(core, keys, line, seal).also {
                    it.requests.told = requestsTold(core)
                    it.requests.visible = { lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED) }
                }
            }
            // The server session (6085), started on its first call; support requests and diagnostics go over it.
            val session = remember(core) { OwnSession(keys, world.server, seal) }
            val version = remember(core) { runCatching { context.packageManager.getPackageInfo(context.packageName, 0).versionName }.getOrNull().orEmpty() }
            // The report window's rules (6137: a report about a person is kept on this device, never sent).
            val reports = remember(core) { ReportSend(core, version) }
            LaunchedEffect(bans) {
                delay(BANS_RETRY_AFTER_START_MS)
                bans.retryLater()
            }
            // ... and whenever the device has a network again (the web's `online` event).
            DisposableEffect(bans) {
                val net = context.getSystemService(ConnectivityManager::class.java)
                val back = object : ConnectivityManager.NetworkCallback() {
                    override fun onAvailable(network: Network) {
                        bans.retryLater()
                    }
                }
                val watching = runCatching { net?.registerDefaultNetworkCallback(back) }.isSuccess && net != null
                onDispose { if (watching) runCatching { net?.unregisterNetworkCallback(back) } }
            }
            // The pair line and its rooms (6147d/e): the rooms stand while the app is in front, the last one left closes the line.
            val pairLine = remember(core) { PairLineHost(keys, world.server) }
            val pairRooms = remember(core) { PairRooms(core, pairLine).also { it.onPresent = pairing::onPeerPresent } }
            // The peer links (6147g): one WebRTC data channel per pair room, built while the rooms stand;
            // 6147h/6147az: with the introduction and the profile's Olm sessions.
            val lineSelf = remember(core) { LineSelf(core, keys, runCatching { PeerOlm(core) }.getOrNull()) }
            val iceServers = remember(core) { IceServers(session) }
            val peerLinks = remember(core) { PeerLinks(context, core, pairLine, pairRooms, iceServers, lineSelf) }
            // 6147dz: the line to a contact's Nest (its knocks answered while the app is in front).
            val nestLine = remember(core) { NestLine(context, core, pairLine, iceServers, lineSelf) }
            val lineTransfers = remember(core) { LineTransfers(core, nestLine, lineSelf) }
            // 6147bg: the 1:1 text through the core's delivery door and queue.
            // 6147df: without a ready line a text goes to the recipient's Nest as well.
            // One wake series for the texts and the guardians' queue (4477ef).
            val lineWake = remember(core) { LineWake(line, keys).also { w -> pairing.requests.wake = { target -> w.wake(target, "contact", null) } } }
            // 6607: the relay mailbox — a send to a person without a Nest is laid there, and what lies there for me is taken on open.
            val relayMailbox = remember(core) { RelayMailbox(core, { lineSelf.me() }, seal::publicKey, seal::openingKey).also { pairing.mailbox = it } }
            val lineOutbox = remember(core) { LineOutbox(core, lineSelf, peerLinks, lineWake, NestMailRoute(core, pairLine, lineSelf, nestLine, lineTransfers, relayMailbox)).also { relayMailbox.queued = it::waitingReceipts } }
            // 4477nv/ow: the calendar's packets — one instance, it is a queue family of the outbox.
            val calendarOutbox = remember(core) { CalendarOutbox(core, lineSelf, lineOutbox) }
            // 7428: the pictures and files of the chats; before the other queues, as the web's flush runs them after the text.
            val chatFiles = remember(core) { eu.aregoland.app.live.FileOutbox(core, lineSelf, lineOutbox) }
            // 4477rb: the shared tasks' and lists' packets, a queue family of the same outbox.
            val taskOutbox = remember(core) { TaskOutbox(core, lineSelf, lineOutbox).also { it.tidyEchoes() } }
            // 4477zy: the household's shopping list, a queue family of the same outbox.
            val shoppingOutbox = remember(core) { ShoppingOutbox(core, lineSelf, lineOutbox) }
            val household = remember(core) { HouseholdList(core, shoppingOutbox) }
            // 6147k: what comes in on the line — the 1:1 text and the receipts.
            // 4477cr/cs/dx: the guardians' queue of a child account and its send over the server line —
            // a run after each queueing and at every presence (`auth_ok`, `presence_update`); 4477ct: the receipts.
            val guardianRelay = remember(core) { GuardianRelay(core) { lineSelf.me() } }
            val relaySend = remember(core) {
                GuardianRelaySend(core, guardianRelay, session, { lineSelf.me() }, lineSelf::sign, lineSelf::publicJwk)
                    .also { s ->
                        guardianRelay.onQueued = { s.flush() }
                        s.wake = { target, answered -> lineWake.wake(target, "family", null, answered) }
                    }
            }
            // 4478k: a guardian's contact revoke on a child account, through the own inbox room.
            val childRevoke = remember(core) { ChildRevoke(core, session, { lineSelf.me() }, lineSelf::sign, lineSelf::publicJwk) }
            // 4478q: a guardian's setting on a child account, opened with the seal key (6331).
            val receipts = remember(core) { GuardianReceipts(core, session, lineSelf::sign, lineSelf::publicJwk) }
            val childSettings = remember(core) { ChildSettings(core, seal, { lineSelf.me() }, receipts) { k, g -> settingNotice(core, k, g) } }
            // 7283v: a contact a guardian released for a child account.
            val childGrant = remember(core) { ChildGrant(core, seal, { lineSelf.me() }, receipts) { RequestAnswer(core, bans, pairing) } }
            // 4478u: the child status of the sign-in answer, before every other listener.
            val childStatus = remember(core) { ChildStatus(core) { RequestAnswer(core, bans, pairing) } }
            // 4478m: a child account asks its guardians for what they hold, at sign-in and on a newly proven guardian device.
            // 4478n: the child's report to its guardians — at sign-in, on their pull, after a recorded change.
            val childState = remember(core) {
                ChildGuardianState(core, session, guardianRelay, { lineSelf.me() }, lineSelf::sign, lineSelf::publicJwk).also { st ->
                    childRevoke.stateChanged = st::changed
                    childGrant.stateChanged = st::changed
                    childSettings.stateChanged = st::changed
                    pairing.requests.releaseChanged = st::changed
                }
            }
            val childPulls = remember(core) { ChildPulls(core, session, guardianRelay, { lineSelf.me() }).also { p -> LineRoster.onProven = p::onProven } }
            // 6463: a refused session or the `account_deleted` ping asks whoami with the owner proof; a proven 410 ends the session, the data stays.
            // 6506: the same proven whoami at start and every sign-in keeps the own AL-ID (card 2 `saveAlId`).
            val accountEnd = remember(core) { eu.aregoland.app.account.AccountEnd(core, keys, line, session).also { it.start() } }
            val serverFrames = remember(core) {
                ServerFrames(session).also { f ->
                    f.listen(accountEnd::onFrame)
                    f.listen(childStatus::onFrame)
                    f.listen(relaySend::onFrame)
                    f.listen(childRevoke::onFrame)
                    f.listen(childGrant::onFrame)
                    f.listen(childSettings::onFrame)
                    f.listen(childPulls::onFrame)
                    f.listen(childState::onFrame)
                    f.listen(pairing::onFrame)
                    f.start()
                }
            }
            // 4478au: somebody without a room here, like a fellow member of a house, waits in ours (`pair_knock`); and whom something waits for.
            remember(core) {
                pairRooms.also { r ->
                    r.owed = lineOutbox::houseRooms
                    serverFrames.listen { type, frame -> if (type == "pair_knock") r.knock(frame.optString("peer")) }
                }
            }
            // 4478cy: what this device sends into a house; 4478cw/cx: what a house's members send me, sealed into my own inbox.
            val houseLine = remember(core) { eu.aregoland.app.house.HouseLine(core, lineSelf, session, context.getString(R.string.spaces__unnamedHouse)) }
            // 4478cz: this device's own lines to its houses' nodes, beside the server for the same frames.
            val houseNodes = remember(core) { eu.aregoland.app.house.HouseNodes(core, keys, session, houseLine).also { houseLine.nodes = it } }
            // 6791bd: a house's points to its members, a queue family of the same outbox; they follow my finished tasks.
            val housePoints = remember(core) {
                eu.aregoland.app.house.HousePoints(core, houseLine, HousePointsOutbox(core, lineOutbox), lineSelf::me, lineOutbox::openTo)
            }
            val houseInbox = remember(core) { eu.aregoland.app.house.HouseInbox(core, lineSelf, lineWake::alive, houseLine, houseNodes).also { it.points = housePoints }.also { houseNodes.look() }.also { serverFrames.listen(it::onFrame) } }
            // 4477ha: Alltag's read model; its tasks' photos and the children's names serve a house's page too.
            val dayView = remember(core) { DayView(core, context.getString(R.string.menschen__unknownLabel), guardianRelay::deviceIds, calendarOutbox, taskOutbox, shoppingOutbox) }
            // 4478au: a house's tasks to its members and its node, a queue family of the same outbox.
            val houseTaskOutbox = remember(core) { HouseTaskOutbox(core, lineSelf, lineOutbox, houseLine, taskOutbox::photos).also { it.finished = housePoints::finished } }
            // 4477eb: a typed or scanned short code redeemed over the same session (route code-redeem, GET /code/<code>).
            val redeem = remember(core) { ShortCodeRedeem(core, RequestAnswer(core, bans, pairing), guardianRelay) { code, presence -> session.redeemCode(code, presence) } }
            // 4477ew: the one reader for what the camera reads.
            val scan = remember(core) { ScanClassify(core, redeem) }
            val requestPolicy = remember(core) { RequestPolicy(core, keys, line) }
            // The reports kept on this device (6097n); 4478eo: a house's page is reported, and a kept report of one sent later.
            val kept = remember(core) { KeptReports(core) }
            val houseReport = remember(core) { eu.aregoland.app.house.HouseReport(core, session, houseLine, kept, version).also { kept.houses = it } }
            // 4478dt: joining a house by invitation; every sign-in and every `join_response` fetches the answers.
            val houseJoin = remember(core) {
                eu.aregoland.app.house.HouseJoin(core, lineSelf, session, houseLine, houseNodes, lineWake, scan, requestPolicy, guardianRelay, receipts, houseReport, context, ::notice).also { serverFrames.listen(it::onFrame) }
            }
            // 4478b: linking a child on the guardian's side — the code, the child's request, my yes, my card to the child.
            val childLink = remember(core) {
                eu.aregoland.app.account.ChildLink(core, keys, line, session, seal, pairing, accountEnd, lineSelf::sign) { notice(getString(it)) }
                    .also { serverFrames.listen(it::onFrame) }
            }
            // 4476bw: a scanned device joins this account; the acknowledgement comes into the own inbox room.
            val addDevice = remember(core) {
                AddDevice(core, keys, line, OwnAccount(core, keys, line), { target, frame -> session.relayToInbox(target, frame) })
                    .also { serverFrames.listen(it::onFrame) }
            }
            // 7240: the wishes for Aregoland (Hilfe → „Mitreden"); a knock and every sign-in ask for news.
            val wishes = remember(core) {
                PublicWishes(
                    core,
                    { route, path, query, body -> session.call(route, path, query, body) },
                    eu.aregoland.app.account.DeviceConfirm(core, keys, line),
                ) { text, wish -> notice(getString(text, wish)) }.also { serverFrames.listen(it::onFrame) }
            }
            val shareNotices = remember(core) { ShareNotices(this, core, ::notice) }
            // 4477up: what waits in „Mit dir geteilt" and is known by now goes when the app comes to the front.
            val shareConsent = remember(core) { ShareConsent(core, calendarOutbox, shoppingOutbox) }
            val lineInbox = remember(core) { LineInbox(core, lineSelf, peerLinks, lineOutbox, guardianRelay, listOf(CalendarInbox(core, HeldCalendarInvites(core, guardianRelay), calendarOutbox, shareNotices) { lineSelf.me() }, TaskInbox(core, shareNotices, taskOutbox) { lineSelf.me() }, ShoppingInbox(core, shareNotices, shoppingOutbox) { lineSelf.me() }, HouseTaskInbox(core, houseLine) { lineSelf.me() }, HousePointsInbox(housePoints), FamilyRoundInbox(core, pairRooms::refreshSoon))) { type -> messageWord(type) }.also { relayMailbox.sink = it::fromNest } }
            // 6473: an incoming contact request (and a pairing without evidence the server let through) —
            // shown in People, handed to the guardians on a locked child, answered at once for a held contact.
            val requestReceive = remember(core) {
                RequestReceive(core, guardianRelay, pairing, { lineSelf.me() }, seal::openingKey, session::taken) { name -> requestNotice(name) }
                    .also { serverFrames.listen(it::onFrame); relayMailbox.requestSink = it::takeMailed }
            }
            // 7109: a contact recommends somebody — shown in People, answered there.
            remember(core) {
                ShareReceive(core, { lineSelf.me() }, seal::openingKey, session::taken, ::recommendNotice).also { serverFrames.listen(it::onFrame) }
            }
            // 6470: an incoming pairing (someone redeemed my code) — the contact taken in, opened with the seal key of 6331.
            remember(core) {
                PairingReceive(core, RequestAnswer(core, bans, pairing), requestReceive, { lineSelf.me() }, seal::openingKey, session::taken, { name -> contactNotice(name) }) { eu.aregoland.app.account.LinkedChildren(core).reapplyNames() }
                    .also { serverFrames.listen(it::onFrame) }
            }
            // 6147fu: a packet a contact's Nest carried for them into my inbox — the seal key of 6331 opens it.
            remember(core) {
                val sealKey = DeviceSealKey(core, HardwareKeyStore)
                NestCarryIn(core, { lineSelf.me() }, sealKey::openingKey, lineSelf::sign, lineSelf::publicJwk, lineInbox::fromNest) { t, f -> session.relayToInbox(t, f, once = true) }
                    .also { serverFrames.listen(it::onFrame) }
            }
            // 6573: this composition's signed-in line and its reader end with it. An activity recreate
            // (language, rotation, leaving and reopening) composes anew while the core stays open; without
            // this the old line stood beside the new one and every live frame arrived once per line.
            DisposableEffect(serverFrames) {
                onDispose {
                    serverFrames.stop()
                    houseJoin.stop()
                    houseNodes.stop()
                    housePoints.stop()
                    houseLine.stop()
                    pairing.stop()
                    session.shut()
                }
            }
            // 6147fr: the plain mail my own Nest kept, taken at every start.
            val ownNest = remember(core) { OwnNest(core) }
            val ownNestMail = remember(core) { OwnNestMail(core, ownNest, OwnNestRest(core, ownNest), { lineSelf.me() }, lineInbox::fromNest).also { it.bodySink = lineInbox::fromNestBody } }
            // 6591b: the own Nest's direct line — its requests go there when its address is out of reach.
            val ownNestLine = remember(core) { OwnNestLine(context, pairLine, iceServers, lineSelf, ownNest) {
                    // 6591c: the account's device list, for the stand-ins of its Nests.
                    ownNest.listBody()?.let { body -> session.call("identity-list", emptyList(), "[]", body).takeIf { it.status.toInt() == 200 }?.body }
                }.also { it.onReachable = ownNestMail::poke } }
            // 4476bx: the line between the person's own devices.
            val ownDevices = remember(core) {
                OwnDeviceLine(context, core, keys, line, pairLine, iceServers, OwnAccount(core, keys, line)::ensureSecret) {
                    ownNest.listBody()?.let { body -> session.call("identity-list", emptyList(), "[]", body) }
                }.also {
                    it.onBroken = { notice(getString(R.string.settings__deviceSyncBrokenToast)) }
                    serverFrames.listen(it::onFrame)
                    addDevice.onJoined = it::refresh
                }
            }
            // 4476by: what travels over it.
            // 4476fd: the account key and the list of the person's own devices, each with its proof.
            val accountDevices = remember(core) {
                val key = eu.aregoland.app.account.AccountKey(core, keys)
                val devices = eu.aregoland.app.account.AccountDevices(core, keys, seal, lineSelf, key) { ownDeviceFacts() }
                ownDevices.onListed = { all, _ ->
                    devices.prune(all)
                    houseLine.ownDevices(all)
                }
                devices.onHouses = { learned -> if (learned == null) houseLine.ownDevices() else houseLine.ownDeviceLearned(learned) }
                houseLine.present = ownDevices::present
                ownDevices.onInitial = devices::start
                key to devices
            }
            // 4476ff: that list to my contacts.
            val ownRoster = remember(core) { eu.aregoland.app.live.OwnRoster(core, lineSelf, peerLinks, lineOutbox, accountDevices.first, accountDevices.second) }
            val syncEngine = remember(core) { SyncEngine(core, ownDevices, SyncPots.of(core, accountDevices.first, accountDevices.second) { type -> messageWord(type) } + SyncPots.ofChildren(core, pairRooms::refreshSoon) + eu.aregoland.app.house.OwnHousePot(core, houseLine, houseInbox)) }
            DisposableEffect(pairRooms) {
                val owner = this@MainActivity.lifecycle
                val watch = LifecycleEventObserver { _, event ->
                    when (event) {
                        Lifecycle.Event.ON_START -> {
                            wishes.front(true)
                            houseNodes.front()
                            lineWake.resume()
                            lineInbox.start()
                            lineOutbox.start()
                            ownRoster.start()
                            nestLine.start()
                            lineTransfers.start()
                            peerLinks.start()
                            pairRooms.start()
                            ownNestLine.startAsync()
                            syncEngine.start()
                            ownDevices.start()
                            ownNestMail.poke()
                            relayMailbox.takeOnOpen()
                            relayMailbox.layHeld() // 6826: deposits an earlier run could not lay
                            Thread({ accountDevices.second.start() }, "account-devices").start()
                            Thread({
                                runCatching { shareConsent.reconcile() }.onFailure { Log.w("ShareConsent", "waiting shares not checked", it) }
                                // 4477zj: what the meal plan needs stands on the shopping list, that of past days goes.
                                runCatching { household.fromMealPlan() }.onFailure { Log.w("HouseholdList", "meal plan not reckoned", it) }
                            }, "share-consent").start()
                        }
                        Lifecycle.Event.ON_STOP -> {
                            wishes.front(false)
                            houseNodes.away()
                            // 6469: held wake catch-ups go before the app can be frozen.
                            lineWake.flush()
                            lineInbox.stop()
                            ownRoster.stop()
                            lineOutbox.stop()
                            lineTransfers.stop()
                            nestLine.stop()
                            ownNestLine.stop()
                            ownDevices.stop()
                            syncEngine.stop()
                            peerLinks.stop()
                            pairRooms.stop()
                        }
                        else -> Unit
                    }
                }
                owner.addObserver(watch)
                val net = context.getSystemService(ConnectivityManager::class.java)
                val back = object : ConnectivityManager.NetworkCallback() {
                    override fun onAvailable(network: Network) {
                        ownDevices.nudge()
                        // 6775b: another network — every own Nest is asked and looked for anew.
                        ownNest.resetReachability()
                        pairLine.wake()
                        houseNodes.back()
                    }

                    override fun onLost(network: Network) = houseNodes.offline()
                }
                val watching = runCatching { net?.registerDefaultNetworkCallback(back) }.isSuccess && net != null
                onDispose {
                    owner.removeObserver(watch)
                    if (watching) runCatching { net?.unregisterNetworkCallback(back) }
                    lineInbox.stop()
                    lineOutbox.stop()
                    ownDevices.close()
                    syncEngine.close()
                    peerLinks.stop()
                    pairRooms.stop()
                }
            }
            // The support requests of this device (6097c/d): sent, answers fetched, requests closed over the same session.
            val tickets = remember(core) {
                SupportTickets(core, { route, body, requestId -> session.call(route, emptyList(), "[]", body, requestId = requestId) }, version)
            }
            // The diagnostics (6097am/aw): „Jetzt senden" and the daily send go over the same session.
            val diagnostics = remember(core) {
                Diagnostics.of(context, core) { route, body -> session.call(route, emptyList(), "[]", body, requestId = null) }
                    // The network probe (6097ay): every native call of the route table from here on.
                    .also { NetProbe.start(it, world.server) }
            }
            // „Automatisch senden" (development phase only, 2166): the first look after the start settles, then once an hour.
            LaunchedEffect(diagnostics) {
                if (!Diagnostics.DEVELOPMENT_PHASE) return@LaunchedEffect
                delay(Diagnostics.AUTO_FIRST_CHECK_MS)
                while (true) {
                    withContext(Dispatchers.IO) { runCatching { diagnostics.autoTick() } }
                    delay(Diagnostics.AUTO_CHECK_EVERY_MS)
                }
            }
            // The reports kept on this device (6097n–p): their lock, the settings, the copy from the report sheet.
            val reportsLock = remember(core) { ReportsLock(core) }
            val reportSettings = remember(core) { ReportSettings(core) }
            // 6238: a kept report's fingerprint is signed here and confirmed by us (only the fingerprint leaves).
            remember(core) { ReportProof(kept, keys, session).also { p -> kept.prover = p::later } }
            val keep = remember(core) { ReportKeep(core, kept, reportsLock, reports.device) }
            // 6463j: a proven end covers the app (2.4.27a); its recheck alone takes it back.
            if (accountEnd.ended) {
                eu.aregoland.app.ui.start.AccountEndedScreen(accountEnd::recheck)
                return
            }
            AppHome(
                remember(core) { DashboardTiles(core) },
                remember(core) {
                    // 4477cf: the chat's send goes through the line's delivery door.
                    PeopleList(
                        core, PeopleList.Texts.of(context), bans, pairing, reports, keep,
                        sendText = { contact, text, msgId, sentAt -> lineOutbox.sendText(contact, text, msgId, sentAt) },
                        chatSigns = { room, sent -> lineOutbox.chatSigns(room, sent) },
                        sendFile = chatFiles::send,
                        fileUnread = { notice(getString(R.string.spaces__fileReadFailed)) },
                        calendarSend = calendarOutbox,
                        householdSend = shoppingOutbox,
                    )
                },
                tickets,
                reportsLock,
                reportSettings,
                kept,
                remember(core) { Manual.of(context, core) },
                diagnostics,
                remember(core) { SecurityStatus.of(context, keys) },
                // 4477dm: my own contact code registers over the same session (route code-create).
                remember(core) { MyCode(core, OwnContactCode(core, keys, seal) { route, body -> session.call(route, emptyList(), "[]", body, requestId = null) }) },
                // 6515: with the switches for contact requests (signed push and fetch over the line).
                remember(core) { SettingsFacts(core, requestPolicy) },
                redeem,
                scan,
                // 6422f: „App Einstellungen" — language and start screen.
                remember(core) { AppSettings(core) },
                // 4477ha: Alltag's read model (the core's day map, above) and its colours.
                // 4477nv: an appointment change goes to its invitees through the delivery door.
                dayView,
                remember(core) { DayPaint(core) },
                wishes,
                // 4478a: the list of my houses.
                remember(core) {
                    val paint = DayPaint(core)
                    val page = eu.aregoland.app.house.HousePage(core, paint, houseLine, context.getString(R.string.menschen__unknownLabel))
                    HouseList(
                        core, paint, page, houseJoin, scan,
                        eu.aregoland.app.house.HouseTaskPage(core, page, houseLine, houseTaskOutbox, dayView),
                        eu.aregoland.app.house.HouseEventPage(core, page, houseLine, session, lineWake, dayView),
                        housePoints,
                    )
                },
                childLink,
                addDevice,
                remember(core) { RestoreQuestion(core, ownDevices::resumeAfterChoice) },
                // 7282b: the own Wolke.
                cloud = remember(core) {
                    val fetch = eu.aregoland.app.cloud.CloudFetch(core, eu.aregoland.app.cloud.CloudPc(ownDevices), { lineSelf.me() }, seal::openingKey)
                    eu.aregoland.app.cloud.CloudList(core, eu.aregoland.app.cloud.CloudFiles(context, fetch), eu.aregoland.app.cloud.CloudPictures(context, core, fetch))
                },
                invite = invite,
                onInvite = { invite = null },
                shared = shared,
                onShared = { shared = null },
            )
            return
        }
        val account = remember(core) { OwnAccount(core, keys, line) }
        val kind = getString(R.string.deviceProfile__kind__android)
        val door = remember(core) { JoinDoor(core, keys, line, world.server, DeviceSealKey(core, HardwareKeyStore), account::challenge, kind) }
        FirstRun(
            state = firstRun,
            createAccount = { account.create("") },
            settle = door.join::settle,
            onComplete = { done = true },
            holdNotice = { DeviceHoldNotice(door.join, Modifier.padding(bottom = 12.dp)) },
            joinStep = { onBack, onDone -> JoinScreen(door, onBack, onDone) },
        ) { onDone ->
            LevelStep(remember(core) { OwnLevel(core, keys, line) }, onDone)
        }
    }

    /**
     * 4478s: the child's notice of a guardian's changed setting — the whole
     * sentence per category with the guardian's name (`childSettingToastText`,
     * `guardianWho`), else „someone who looks after you".
     */
    private fun settingNotice(core: AppCore, kategorie: String, guardianId: String) {
        // 6417: a guardian's language holds at once (card 0 0.30), not first at the next start.
        if (kategorie == "language") {
            val wanted = AppLanguage.stored(core)
            runOnUiThread { if (!isFinishing && !isDestroyed) AppLanguage.settle(this, wanted) }
        }
        val text = runCatching {
            val who = NameFacts(core).peerLabel(guardianId, getString(R.string.guardianNotice__someone))
            getString(SETTING_NOTICE[kategorie] ?: R.string.guardianNotice__setting__other, who)
        }.getOrNull() ?: return
        notice(text)
    }

    /** 6473: a new contact request announced (`contactRequest.incomingToast`); the row waits in People. */
    private fun requestNotice(name: String?) {
        val text = runCatching { getString(R.string.contactRequest__incomingToast, name ?: getString(R.string.menschen__unknownLabel)) }.getOrNull() ?: return
        notice(text)
    }

    /** 7109: a recommendation announced (`contactShare.incomingToast`); the row waits in People. */
    private fun recommendNotice(from: String?, name: String?) {
        val text = runCatching {
            val unknown = getString(R.string.menschen__unknownLabel)
            getString(R.string.contactShare__incomingToast, from ?: unknown, name ?: unknown)
        }.getOrNull() ?: return
        notice(text)
    }

    /** 7109: what became of my own requests while nobody was at the tap (`tellLateRefusal`, `onOutboxExpired`). */
    private fun requestsTold(core: AppCore) = object : RequestSend.Told {
        override fun refusedLate(target: String, name: String?, house: Boolean) {
            val who = NameFacts(core).peerLabel(target, getString(R.string.menschen__unknownLabel), name)
            notice(getString(if (house) R.string.contactRequest__refusedHouse else R.string.contactRequest__refusedLink, who))
        }

        override fun ended(jobs: List<org.json.JSONObject>) {
            val job = jobs.singleOrNull() ?: return notice(getString(R.string.contactOutbox__expiredMany, jobs.size.toString()))
            val name = (job.opt("targetDisplayName") as? String).orEmpty().ifEmpty { getString(R.string.contactOutbox__unnamed) }
            val text = when (job.optString("kind")) {
                "sym-pairing" -> R.string.contactOutbox__expiredPairing
                "contact-share" -> R.string.contactOutbox__expiredShare
                else -> R.string.contactOutbox__expiredRequest
            }
            notice(getString(text, name))
        }
    }

    /** 6958k: a new contact announced (`contactRequest.nowContactToast`), named as everywhere. */
    private fun contactNotice(name: String?) {
        val text = runCatching { getString(R.string.contactRequest__nowContactToast, name ?: getString(R.string.menschen__unknownLabel)) }.getOrNull() ?: return
        notice(text)
    }

    /** `detectOwnDeviceFacts`: how the person's other devices name this one (card 2 part `roster`). */
    private fun ownDeviceFacts(): Pair<org.json.JSONObject, String> {
        val info = runCatching { packageManager.getPackageInfo(packageName, 0) }.getOrNull()
        @Suppress("DEPRECATION")
        val code = info?.let { if (android.os.Build.VERSION.SDK_INT >= 28) it.longVersionCode else it.versionCode.toLong() }
        val facts = org.json.JSONObject().put("kind", "android").put("shell", "app").put("appVersion", info?.let { "${it.versionName} ($code)" }.orEmpty())
        return facts to getString(R.string.deviceProfile__kind__android)
    }

    /** What a chat's row says for a medium, a call or a request to call back (`message-preview.ts`). */
    private fun messageWord(type: String): String? = when (type) {
        "image" -> R.string.chat__messageText__image
        "audio" -> R.string.chat__messageText__voice
        "file" -> R.string.chat__file__fallbackName
        "call" -> R.string.chat__messageText__call
        "callbackWaiting" -> R.string.absence__callbackWaiting
        "callbackAsks" -> R.string.absence__callbackAsks
        else -> null
    }?.let(::getString)

    /** A passing notice over whatever screen stands; callable from any thread. */
    private fun notice(text: String) {
        runOnUiThread {
            try {
                Toast.makeText(applicationContext, text, Toast.LENGTH_LONG).show()
            } catch (_: Throwable) {
            }
        }
    }

    private fun leaveForBrowser() {
        Log.w("aregoland-start", "root detected — the native app ends, the browser opens")
        try {
            Toast.makeText(applicationContext, R.string.nativeApp__rootedBrowserOnly, Toast.LENGTH_LONG).show()
        } catch (_: Throwable) {
        }
        LinkActivity.browse(this, Uri.parse(BROWSER_ADDRESS))
        finish()
    }

    private companion object {
        const val BROWSER_ADDRESS = "https://app.aregoland.eu/"

        /** 4478s: each category's notice (`guardianNotice.setting.*`); the rest says „a setting". */
        val SETTING_NOTICE = mapOf(
            "language" to R.string.guardianNotice__setting__language,
            "start_screen" to R.string.guardianNotice__setting__startScreen,
            "notifications" to R.string.guardianNotice__setting__notifications,
            "quiet_hours" to R.string.guardianNotice__setting__quietHours,
            "visible_spaces" to R.string.guardianNotice__setting__visibleSpaces,
            "fsk" to R.string.guardianNotice__setting__fsk,
            "room_likes" to R.string.guardianNotice__setting__roomLikes,
            "call_votes" to R.string.guardianNotice__setting__callVotes,
            "world" to R.string.guardianNotice__setting__world,
            "allow_links" to R.string.guardianNotice__setting__allowLinks,
            "space_search" to R.string.guardianNotice__setting__spaceSearch,
            "strangers" to R.string.guardianNotice__setting__strangers,
        )

        /** The web's „retry on next start": once, 15 s after boot (identity and network settle). */
        const val BANS_RETRY_AFTER_START_MS = 15_000L
    }
}
