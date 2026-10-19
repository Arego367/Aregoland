package eu.aregoland.shell

import android.content.Context
import eu.aregoland.shell.core.ShellWorld

/**
 * Which world the shell starts in (3461w). One word in the shell's own
 * preferences, set only by `set_world` (the page asks after the person
 * confirmed the switch) — never by a link, a push or a start intent.
 */
object WorldPrefs {
    private const val FILE = "aregoland_shell_world"
    private const val KEY = "world"

    fun read(ctx: Context): ShellWorld =
        ShellWorld.fromWire(ctx.getSharedPreferences(FILE, Context.MODE_PRIVATE).getString(KEY, null)) ?: ShellWorld.LIVE

    /** Written before the restart, so the next start already reads it. */
    fun save(ctx: Context, world: ShellWorld) {
        ctx.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit().putString(KEY, world.wire).commit()
    }
}
