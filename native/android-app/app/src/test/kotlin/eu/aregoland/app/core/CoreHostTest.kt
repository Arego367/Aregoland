package eu.aregoland.app.core

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/**
 * The app opens the core through its Kotlin face (cover 4076b, card 0.135):
 * the real core (host build, loaded by JNA; build-app.sh sets jna.library.path)
 * behind [CoreHost], with a software wrapping key in place of the AndroidKeyStore
 * one — the wrapping code is the same.
 *
 *  * a fresh profile is created, carries every card, keeps what an action wrote
 *    across a reopen with the wrapped key;
 *  * a store whose key blob is missing, or was wrapped by another key store
 *    key, is answered KeyGone and left byte for byte as it was — never a new
 *    key over an existing store;
 *  * a profile id outside [A-Za-z0-9_-] never reaches the disk.
 *
 * Runs in the same Robolectric sandbox as every other test that touches the
 * core (4477ay): the core keeps ONE set of callbacks per process, the last
 * class loader's. Run here as plain JUnit, this class loaded the bindings a
 * second time in the system class loader, and every later signer from the
 * sandbox was looked up in the wrong handle map — the test JVM aborted.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class CoreHostTest {

    @get:Rule
    val dir = TemporaryFolder()

    private fun softVault(): SealKeyVault {
        var key: SecretKey? = null
        return SealKeyVault(
            wrappingKey = { key },
            createWrappingKey = { KeyGenerator.getInstance("AES").apply { init(256) }.generateKey().also { key = it } },
        )
    }

    /** The first `act` row of the bindings smoke table (card 0.133): card, action, text its read model then shows. */
    private fun firstAction(): Triple<UByte, String, String> {
        val table = File(System.getProperty("user.dir"), "../../shared/bindings/smoke.tsv")
        val f = table.readLines().first { it.isNotBlank() && !it.startsWith("#") && it.split('\t')[1] == "act" }.split('\t')
        return Triple(f[0].toUByte(), f[2], f[3])
    }

    private fun opened(start: CoreHost.CoreStart): CoreHost.CoreStart.Open {
        if (start !is CoreHost.CoreStart.Open) fail("not open: $start ${(start as? CoreHost.CoreStart.Failed)?.detail}")
        return start as CoreHost.CoreStart.Open
    }

    @Test
    fun freshProfileKeepsItsStateAcrossAReopen() {
        val root = dir.newFolder("core")
        val vault = softVault()
        val (card, action, mustContain) = firstAction()

        val first = opened(CoreHost.open(root, CoreHost.World.TEST, "p0", vault))
        assertTrue("created", first.created)
        val cards = first.core.cards().map { it.toInt() }
        // Every card but 1 (the table of contents has no rules), in card order.
        assertEquals(listOf(0) + (2..14).toList(), cards)
        first.core.act(card, action)
        assertTrue(first.core.read(card).contains(mustContain))
        first.core.close()

        assertTrue(File(root, "test/p0.sqlite").isFile)
        // iv 12 + key 32 + GCM tag 16
        assertEquals(60, File(root, "test/p0.seal").length())

        val again = opened(CoreHost.open(root, CoreHost.World.TEST, "p0", vault))
        assertTrue("not created again", !again.created)
        assertTrue("state after reopen", again.core.read(card).contains(mustContain))
        again.core.close()
    }

    @Test
    fun missingOrForeignKeyLeavesTheStoreUntouched() {
        val root = dir.newFolder("core")
        val vault = softVault()
        opened(CoreHost.open(root, CoreHost.World.TEST, "p0", vault)).core.close()
        val store = File(root, "test/p0.sqlite")
        val seal = File(root, "test/p0.seal")
        val before = store.readBytes()

        // Another key store key (a reset key store, another install): KeyGone.
        assertTrue(CoreHost.open(root, CoreHost.World.TEST, "p0", softVault()) is CoreHost.CoreStart.KeyGone)
        // The wrapped key is gone: KeyGone, and no new key is laid.
        seal.delete()
        assertTrue(CoreHost.open(root, CoreHost.World.TEST, "p0", vault) is CoreHost.CoreStart.KeyGone)
        assertTrue("no new key over the store", !seal.exists())
        assertArrayEquals(before, store.readBytes())
    }

    @Test
    fun wipeRemovesStoreAndKeyAndTheNextOpenStartsFresh() {
        val root = dir.newFolder("core")
        val vault = softVault()
        opened(CoreHost.open(root, CoreHost.World.TEST, "p0", vault)).core.close()
        opened(CoreHost.open(root, CoreHost.World.TEST, "p1", vault)).core.close()
        opened(CoreHost.open(root, CoreHost.World.REAL, "p0", vault)).core.close()
        assertTrue(CoreHost.open(root, CoreHost.World.TEST, "p0", softVault()) is CoreHost.CoreStart.KeyGone)

        assertTrue(CoreHost.wipe(root, CoreHost.World.TEST, "p0"))
        assertTrue(File(root, "test").list()!!.none { it.startsWith("p0.") })
        // Another profile and the other world are not touched.
        assertTrue(File(root, "test/p1.sqlite").isFile && File(root, "test/p1.seal").isFile)
        assertTrue(File(root, "real/p0.sqlite").isFile && File(root, "real/p0.seal").isFile)
        val again = opened(CoreHost.open(root, CoreHost.World.TEST, "p0", vault))
        assertTrue("created fresh", again.created)
        again.core.close()
    }

    @Test
    fun worldsKeepSeparateFilesAndIdsStayInTheFolder() {
        val root = dir.newFolder("core")
        assertEquals(File(root, "real/p0.sqlite"), CoreHost.storeFile(root, CoreHost.World.REAL, "p0"))
        for (bad in listOf("", "../p", "a/b", "p.sqlite", "ä")) {
            try {
                CoreHost.open(root, CoreHost.World.TEST, bad, softVault())
                fail("profile id \"$bad\" was taken")
            } catch (e: IllegalArgumentException) {
            }
        }
        assertEquals(0, root.listFiles()!!.size)
    }
}
