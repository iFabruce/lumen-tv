package app.lumen.iptv

import android.content.Context
import android.graphics.Typeface
import androidx.core.content.res.ResourcesCompat

/** Onest, the interface's typeface, for the native screens. */
object Fonts {
    fun medium(c: Context): Typeface = ResourcesCompat.getFont(c, R.font.onest_medium) ?: Typeface.DEFAULT
    fun bold(c: Context): Typeface = ResourcesCompat.getFont(c, R.font.onest_bold) ?: Typeface.DEFAULT_BOLD
}
