package app.lumen.iptv

import android.content.Context
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.os.SystemClock
import android.view.View

/** The logo while a stream loads: its triangle slides out of the L, as in the interface (.mark-loading). */
class LogoLoader(context: Context) : View(context) {
    private val panes = intArrayOf(R.drawable.mark_l, R.drawable.mark_play).map { BitmapFactory.decodeResource(resources, it) }
    private val from = floatArrayOf(0.12f, -0.34f)
    private val paint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG)
    private val at = RectF()
    private var since = 0L

    init {
        visibility = GONE
        contentDescription = labelText(R.string.lumen_loading)
    }

    /** Appears after a short wait: a quick start shows nothing. */
    fun show(on: Boolean) {
        if (on == (visibility == VISIBLE)) return
        since = SystemClock.uptimeMillis()
        visibility = if (on) VISIBLE else GONE
    }

    override fun onDraw(canvas: Canvas) {
        val t = SystemClock.uptimeMillis() - since - 250
        if (t > 0) {
            val beat = (t % 3000) / 1500f
            val x = ((if (beat < 1) beat else 2 - beat) - 0.12f).coerceIn(0f, 0.76f) / 0.76f
            val closed = 1 - x * x * (3 - 2 * x)
            paint.alpha = (t * 255 / 250).coerceAtMost(255).toInt()
            panes.forEachIndexed { i, pane ->
                val dx = from[i] * closed * width
                at.set(dx, 0f, dx + width, height.toFloat())
                canvas.drawBitmap(pane, null, at, paint)
            }
        }
        postInvalidateOnAnimation()
    }
}
