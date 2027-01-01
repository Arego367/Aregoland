package eu.aregoland.app.ui.people

import androidx.activity.compose.BackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import eu.aregoland.app.people.PeopleList
import eu.aregoland.app.ui.dashboard.MenuEntry
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

/** What the page needs of the person: the row of „Menschen" when there is one, and the name it carries there. */
private class PersonRead(val row: JSONObject?, val name: String)

/**
 * The 1:1 chat with the person [id] as a page of its own (4477vq), opened
 * from outside „Menschen" — the small chat of a shared list. Back leads to
 * where it was opened, as does removing or blocking the person; the name leads on to the
 * contact detail, as there.
 */
@Composable
fun PersonChatHost(people: PeopleList, id: String, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit, onTask: (task: String, message: String) -> Unit) {
    val chat = remember(people) { people.chat() }
    val detail = remember(people) { people.detail() }
    var read by remember(id) { mutableStateOf<PersonRead?>(null) }
    LaunchedEffect(people, id) {
        read = withContext(Dispatchers.Default) {
            PersonRead(runCatching { people.entries().firstOrNull { it.optString("id") == id } }.getOrNull(), people.nameOf(id))
        }
    }
    val person = read ?: return
    var detailOpen by rememberSaveable(id) { mutableStateOf(false) }
    if (detailOpen) {
        BackHandler { detailOpen = false }
        ContactDetailHost(detail, id, person.row, people::subscribe, onBack = { detailOpen = false }, onMenu = onMenu, onGone = onBack)
        return
    }
    ChatHost(chat, id, person.name, people::subscribe, onDetail = { detailOpen = true }, onBack = onBack, onMenu = onMenu, onTask = onTask)
}

/** The contact detail of the person [id] as a page of its own (4477jk), opened from a birthday in Alltag; back leads there. */
@Composable
fun PersonDetailHost(people: PeopleList, id: String, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit) {
    val detail = remember(people) { people.detail() }
    var read by remember(id) { mutableStateOf<PersonRead?>(null) }
    LaunchedEffect(people, id) {
        read = withContext(Dispatchers.Default) {
            PersonRead(runCatching { people.entries().firstOrNull { it.optString("id") == id } }.getOrNull(), people.nameOf(id))
        }
    }
    val person = read ?: return
    ContactDetailHost(detail, id, person.row, people::subscribe, onBack = onBack, onMenu = onMenu)
}
