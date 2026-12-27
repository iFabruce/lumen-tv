package app.lumen.iptv

import android.app.Application
import android.content.res.Resources
import java.util.Locale

internal val french: Boolean get() = Locale.getDefault().language == "fr"
internal val uiLocale: Locale get() = Locale.getDefault()

// Both flavors also need localized strings outside activities, e.g. for reminders.
class LumenApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        labels = resources
    }
}

private lateinit var labels: Resources

internal fun labelText(id: Int, vararg args: Any): String =
    if (args.isEmpty()) labels.getString(id) else labels.getString(id, *args)
