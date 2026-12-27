package app.lumen.iptv

import java.util.Locale

internal val french: Boolean get() = Locale.getDefault().language == "fr"
internal val uiLocale: Locale get() = if (french) Locale.FRENCH else Locale.ENGLISH
internal fun tr(fr: String, en: String) = if (french) fr else en
