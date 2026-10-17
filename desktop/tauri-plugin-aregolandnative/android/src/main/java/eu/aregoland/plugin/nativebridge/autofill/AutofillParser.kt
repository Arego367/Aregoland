package eu.aregoland.plugin.nativebridge.autofill

import android.app.assist.AssistStructure
import android.os.Build
import android.view.View
import android.view.autofill.AutofillId
import android.annotation.TargetApi

/**
 * Reads what Android shows the service (597j): the fields that take a user
 * name, a password or a one-time code, and who is asking — the page's domain
 * in a browser, else the app's package.
 *
 * Signals, strongest first: the field's autofill hints (`username`,
 * `password`, `smsOTPCode`, …), the web page's `autocomplete` / `type`
 * attributes, the input type (password, e-mail), then the field's id, name and
 * hint text. A password field with no recognised user field takes the text
 * field right before it as the user field — the usual login form. Those rules
 * are [AutofillFieldRules] (pure, checked by `AutofillLogicCheck`); this file
 * only reads the views.
 */
@TargetApi(Build.VERSION_CODES.O)
object AutofillParser {
    data class Parsed(
        val webDomain: String?,
        val packageName: String,
        val username: AutofillId?,
        val password: AutofillId?,
        val otp: AutofillId?,
    ) {
        val hasLogin get() = username != null || password != null
        val isEmpty get() = !hasLogin && otp == null
    }

    /** The view → the inputs of [AutofillFieldRules.classify]; `null` for a view that takes no text. */
    private fun classify(node: AssistStructure.ViewNode): AutofillFieldRules.Kind? {
        if (node.autofillId == null || node.autofillType != View.AUTOFILL_TYPE_TEXT) return null
        val attrs = node.htmlInfo?.let { info ->
            info.attributes?.associate { (it.first ?: "").lowercase() to (it.second ?: "").lowercase() }.orEmpty()
        }
        val words = listOfNotNull(node.idEntry, attrs?.get("name"), attrs?.get("id"), node.hint?.toString()).joinToString(" ")
        return AutofillFieldRules.classify(node.autofillHints?.toList().orEmpty(), attrs, node.inputType, words)
    }

    fun parse(structure: AssistStructure): Parsed {
        var webDomain: String? = null
        val found = mutableListOf<Pair<AutofillFieldRules.Kind, AutofillId>>()
        fun walk(node: AssistStructure.ViewNode) {
            if (webDomain == null && !node.webDomain.isNullOrBlank()) webDomain = node.webDomain
            classify(node)?.let { kind -> node.autofillId?.let { found.add(kind to it) } }
            for (i in 0 until node.childCount) walk(node.getChildAt(i))
        }
        for (i in 0 until structure.windowNodeCount) walk(structure.getWindowNodeAt(i).rootViewNode)

        val picked = AutofillFieldRules.pick(found)
        return Parsed(webDomain, structure.activityComponent.packageName, picked.username, picked.password, picked.otp)
    }
}
