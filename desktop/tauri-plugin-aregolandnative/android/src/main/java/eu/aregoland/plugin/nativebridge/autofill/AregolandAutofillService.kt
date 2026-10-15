package eu.aregoland.plugin.nativebridge.autofill

import android.annotation.TargetApi
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.CancellationSignal
import android.service.autofill.AutofillService
import android.service.autofill.Dataset
import android.service.autofill.FillCallback
import android.service.autofill.FillRequest
import android.service.autofill.FillResponse
import android.service.autofill.SaveCallback
import android.service.autofill.SaveRequest
import android.view.autofill.AutofillId
import android.widget.RemoteViews
import eu.aregoland.plugin.nativebridge.R

/**
 * Aregoland as Android's autofill service (597j, `13 Passwords Module.md` 13.7).
 *
 * Android asks while a login form is open in an app or — with Chrome's
 * „Mit einem anderen Dienst automatisch ausfüllen" — on a web page. The
 * service offers the vault entries whose web address or app matches
 * ([AutofillMatch]); for an unknown app or page it offers nothing at all. Every
 * row is LOCKED: tapping it opens [AutofillAuthActivity], which asks for the
 * fingerprint, face or device PIN and only then hands Android the values. So a
 * row can show the name and the user name, never a password or a code.
 *
 * Saving new logins is not offered (`onSaveRequest` does nothing): the design
 * has no such prompt.
 */
@TargetApi(Build.VERSION_CODES.O)
class AregolandAutofillService : AutofillService() {
    override fun onFillRequest(request: FillRequest, cancellationSignal: CancellationSignal, callback: FillCallback) {
        val response = try {
            buildResponse(this, request)
        } catch (_: Throwable) {
            null
        }
        callback.onSuccess(response)
    }

    override fun onSaveRequest(request: SaveRequest, callback: SaveCallback) {
        callback.onSuccess()
    }

    companion object {
        /** At most this many entries are offered per field — a list is no search. */
        private const val MAX_ROWS = 5

        fun buildResponse(ctx: Context, request: FillRequest): FillResponse? {
            val structure = request.fillContexts.lastOrNull()?.structure ?: return null
            val parsed = AutofillParser.parse(structure)
            if (parsed.isEmpty) return null
            // Never into Aregoland itself.
            if (parsed.packageName.startsWith(ctx.packageName)) return null
            val matches = AutofillVault.loadIndex(ctx)
                .filter { AutofillMatch.matches(it.url, parsed.webDomain, parsed.packageName) }
                .take(MAX_ROWS)
            if (matches.isEmpty()) return null

            val builder = FillResponse.Builder()
            var rows = 0
            for (item in matches) {
                if (parsed.hasLogin && (item.hasPassword || item.user.isNotEmpty())) {
                    val title = if (item.user.isNotEmpty()) "${item.name} · ${item.user}" else item.name
                    builder.addDataset(lockedDataset(ctx, item, title, AutofillAuthActivity.KIND_LOGIN, parsed))
                    rows++
                }
                if (parsed.otp != null && item.hasOtp) {
                    val title = ctx.getString(R.string.autofill_code_for, item.name)
                    builder.addDataset(lockedDataset(ctx, item, title, AutofillAuthActivity.KIND_OTP, parsed))
                    rows++
                }
            }
            return if (rows > 0) builder.build() else null
        }

        private fun presentation(ctx: Context, item: AutofillVault.Item, title: String): RemoteViews {
            val views = RemoteViews(ctx.packageName, R.layout.autofill_item)
            val letter = item.name.trim().firstOrNull()?.uppercaseChar()?.toString() ?: "?"
            views.setTextViewText(R.id.autofill_item_letter, letter)
            views.setInt(R.id.autofill_item_letter, "setBackgroundColor", item.color)
            views.setTextViewText(R.id.autofill_item_title, title)
            views.setTextViewText(R.id.autofill_item_source, ctx.getString(R.string.autofill_source))
            views.setContentDescription(R.id.autofill_item_root, "$title, ${ctx.getString(R.string.autofill_source)}")
            return views
        }

        private fun lockedDataset(
            ctx: Context,
            item: AutofillVault.Item,
            title: String,
            kind: String,
            parsed: AutofillParser.Parsed,
        ): Dataset {
            val pres = presentation(ctx, item, title)
            val b = Dataset.Builder(pres)
            val ids = ArrayList<AutofillId>()
            if (kind == AutofillAuthActivity.KIND_LOGIN) {
                parsed.username?.let { b.setValue(it, null, pres); ids.add(it) }
                parsed.password?.let { b.setValue(it, null, pres); ids.add(it) }
            } else {
                parsed.otp?.let { b.setValue(it, null, pres); ids.add(it) }
            }
            val intent = Intent(ctx, AutofillAuthActivity::class.java)
                .putExtra(AutofillAuthActivity.EXTRA_ITEM, item.id)
                .putExtra(AutofillAuthActivity.EXTRA_KIND, kind)
                .putExtra(AutofillAuthActivity.EXTRA_TITLE, title)
                .putExtra(AutofillAuthActivity.EXTRA_COLOR, item.color)
            parsed.username?.let { intent.putExtra(AutofillAuthActivity.EXTRA_USER_ID, it) }
            parsed.password?.let { intent.putExtra(AutofillAuthActivity.EXTRA_PASSWORD_ID, it) }
            parsed.otp?.let { intent.putExtra(AutofillAuthActivity.EXTRA_OTP_ID, it) }
            var flags = PendingIntent.FLAG_CANCEL_CURRENT
            // Android writes the form into the intent before it starts the activity.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) flags = flags or PendingIntent.FLAG_MUTABLE
            val requestCode = (item.id + kind).hashCode()
            val pending = PendingIntent.getActivity(ctx, requestCode, intent, flags)
            b.setAuthentication(pending.intentSender)
            return b.build()
        }
    }
}
