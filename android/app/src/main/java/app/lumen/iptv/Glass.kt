package app.lumen.iptv

import android.content.Context
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue

/** The interface's glass panel for native screens: opacity fading from one corner to the other, and a rim of light. */
object Glass {
    fun panel(c: Context, radius: Int, vararg colors: Int = intArrayOf(0xE6363054.toInt(), 0xD018142A.toInt(), 0xA00C0A16.toInt())) =
        GradientDrawable(GradientDrawable.Orientation.TL_BR, colors).apply {
            cornerRadius = dp(c, radius)
            setStroke(dp(c, 1).toInt().coerceAtLeast(1), 0x2EFFFFFF)
        }

    private fun dp(c: Context, v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), c.resources.displayMetrics)
}
