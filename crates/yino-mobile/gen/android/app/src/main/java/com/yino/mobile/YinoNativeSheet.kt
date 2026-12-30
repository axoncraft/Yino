package com.yino.mobile

import android.app.Activity
import android.content.Context
import android.content.DialogInterface
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Looper
import android.text.TextUtils
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.google.android.material.bottomsheet.BottomSheetBehavior
import com.google.android.material.bottomsheet.BottomSheetDialog
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

/**
 * 移动端共用原生 Material 3 底部操作单（BottomSheetDialog）与确认弹窗（MaterialAlertDialogBuilder）底座。
 *
 * 所有短交互操作单、打开方式面板、单选列表与危险二次确认统一复用本组件，
 * 自动跟随系统浅/深色主题、原生水波纹与返回手势，消除 Web 弹窗廉价感与重复 JNI。
 */
internal object YinoNativeSheet {
  private const val TAG = "YinoNativeSheet"
  private val mainHandler = Handler(Looper.getMainLooper())

  @Volatile
  private var explicitDarkTheme: Boolean? = null

  fun setDarkTheme(dark: Boolean) {
    explicitDarkTheme = dark
  }

  private fun isDark(context: Context): Boolean {
    explicitDarkTheme?.let { return it }
    val mask = context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
    return mask == Configuration.UI_MODE_NIGHT_YES
  }

  fun showActionSheet(activity: Activity, specJson: String): String? {
    if (activity.isFinishing || activity.isDestroyed) return null
    if (Looper.myLooper() == Looper.getMainLooper()) {
      Log.w(TAG, "showActionSheet cannot block on main thread")
      return null
    }
    val spec = runCatching { JSONObject(specJson) }.getOrNull() ?: return null
    val title = spec.optClean("title")
    val subtitle = spec.optClean("subtitle")
    val cancelLabel = spec.optClean("cancelLabel").ifEmpty { "取消" }
    val items = spec.optJSONArray("items") ?: return null

    val latch = CountDownLatch(1)
    val resultRef = AtomicReference<String?>(null)
    val settled = AtomicBoolean(false)
    val finish: (String?) -> Unit = { chosen ->
      if (settled.compareAndSet(false, true)) {
        resultRef.set(chosen)
        latch.countDown()
      }
    }

    val posted = mainHandler.post {
      if (activity.isFinishing || activity.isDestroyed) {
        finish(null)
        return@post
      }
      try {
        val dark = isDark(activity)
        val layoutMode = spec.optClean("layout")
        val badge = spec.optClean("badge")
        val dialog = BottomSheetDialog(activity)
        val maxSheetHeight = (activity.resources.displayMetrics.heightPixels * 0.78f).toInt()
        if (layoutMode == "grid") {
          val gridRoot = YinoNativeSheetGrid.buildGridRoot(
            activity = activity,
            dialog = dialog,
            dark = dark,
            title = title,
            subtitle = subtitle,
            badge = badge,
            items = items,
            onSelect = finish,
          )
          dialog.setContentView(gridRoot)
          dialog.setOnShowListener {
            dialog.findViewById<View>(com.google.android.material.R.id.design_bottom_sheet)
              ?.setBackgroundColor(Color.TRANSPARENT)
          }
          dialog.behavior.maxHeight = maxSheetHeight
          dialog.behavior.state = BottomSheetBehavior.STATE_EXPANDED
          dialog.behavior.skipCollapsed = true
          dialog.setOnCancelListener { finish(null) }
          dialog.setOnDismissListener { finish(null) }
          dialog.show()
          return@post
        }
        val surfaceColor = if (dark) Color.rgb(30, 30, 27) else Color.WHITE
        val textPrimary = if (dark) Color.rgb(243, 241, 236) else Color.rgb(23, 22, 20)
        val textSecondary = if (dark) Color.rgb(176, 171, 161) else Color.rgb(82, 78, 73)
        val dividerColor = if (dark) Color.argb(56, 243, 241, 236) else Color.argb(32, 23, 22, 20)
        val accentColor = if (dark) Color.rgb(228, 226, 220) else Color.rgb(28, 27, 24)
        val errorColor = if (dark) Color.rgb(248, 113, 113) else Color.rgb(180, 35, 24)

        val topRadius = dp(activity, 20).toFloat()
        val root = LinearLayout(activity).apply {
          orientation = LinearLayout.VERTICAL
          setPadding(0, dp(activity, 10), 0, dp(activity, 12))
          background = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            setColor(surfaceColor)
            cornerRadii = floatArrayOf(
              topRadius, topRadius, topRadius, topRadius,
              0f, 0f, 0f, 0f,
            )
          }
        }

        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
          val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
          view.setPadding(0, dp(activity, 10), 0, dp(activity, 12) + bars.bottom)
          insets
        }

        // 顶部原生拖把条
        val handle = View(activity).apply {
          background = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(activity, 2).toFloat()
            setColor(dividerColor)
          }
        }
        root.addView(
          handle,
          LinearLayout.LayoutParams(dp(activity, 36), dp(activity, 4)).apply {
            gravity = Gravity.CENTER_HORIZONTAL
            bottomMargin = dp(activity, 12)
          },
        )

        if (title.isNotEmpty() || subtitle.isNotEmpty()) {
          val header = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(activity, 20), 0, dp(activity, 20), dp(activity, 12))
          }
          if (title.isNotEmpty()) {
            header.addView(
              TextView(activity).apply {
                text = title
                setTextColor(textPrimary)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
                typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
                maxLines = 2
                ellipsize = TextUtils.TruncateAt.END
              },
            )
          }
          if (subtitle.isNotEmpty()) {
            header.addView(
              TextView(activity).apply {
                text = subtitle
                setTextColor(textSecondary)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                maxLines = 2
                ellipsize = TextUtils.TruncateAt.MIDDLE
                setPadding(0, dp(activity, 3), 0, 0)
              },
            )
          }
          root.addView(header)
          root.addView(dividerView(activity, dividerColor))
        }

        val listContainer = LinearLayout(activity).apply {
          orientation = LinearLayout.VERTICAL
        }
        var lastSection: String? = null
        for (index in 0 until items.length()) {
          val item = items.optJSONObject(index) ?: continue
          val id = item.optClean("id")
          val label = item.optClean("label")
          if (id.isEmpty() || label.isEmpty()) continue
          val itemSubtitle = item.optClean("subtitle")
          val section = item.optClean("section")
          val selected = item.optBoolean("selected", false)
          val chevron = item.optBoolean("chevron", false)
          val danger = item.optBoolean("danger", false)
          val disabled = item.optBoolean("disabled", false)

          if (section.isNotEmpty() && section != lastSection) {
            if (lastSection != null) {
              listContainer.addView(dividerView(activity, dividerColor))
            }
            listContainer.addView(
              TextView(activity).apply {
                text = section
                setTextColor(textSecondary)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
                typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
                setPadding(dp(activity, 20), dp(activity, 12), dp(activity, 20), dp(activity, 4))
              },
            )
            lastSection = section
          }

          val row = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = dp(activity, 52)
            setPadding(dp(activity, 20), dp(activity, 10), dp(activity, 20), dp(activity, 10))
            isClickable = !disabled
            isFocusable = !disabled
            alpha = if (disabled) 0.45f else 1f
            background = rippleDrawable(activity)
            if (!disabled) {
              setOnClickListener {
                finish(id)
                dialog.dismiss()
              }
            }
          }

          val textCol = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
          }
          textCol.addView(
            TextView(activity).apply {
              text = label
              setTextColor(
                when {
                  danger -> errorColor
                  selected -> accentColor
                  else -> textPrimary
                },
              )
              setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
              typeface = if (selected) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
              maxLines = 2
              ellipsize = TextUtils.TruncateAt.END
            },
          )
          if (itemSubtitle.isNotEmpty()) {
            textCol.addView(
              TextView(activity).apply {
                text = itemSubtitle
                setTextColor(textSecondary)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                maxLines = 2
                ellipsize = TextUtils.TruncateAt.END
                setPadding(0, dp(activity, 2), 0, 0)
              },
            )
          }
          row.addView(
            textCol,
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f),
          )

          if (selected) {
            row.addView(
              TextView(activity).apply {
                text = "✓"
                setTextColor(accentColor)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
                typeface = Typeface.DEFAULT_BOLD
                setPadding(dp(activity, 12), 0, 0, 0)
              },
            )
          } else if (chevron) {
            row.addView(
              TextView(activity).apply {
                text = "›"
                setTextColor(textSecondary)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
                setPadding(dp(activity, 12), 0, 0, 0)
              },
            )
          }

          listContainer.addView(row)
        }

        val scroll = ScrollView(activity).apply {
          isVerticalScrollBarEnabled = false
          addView(listContainer)
        }
        root.addView(
          scroll,
          LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            0,
            1f,
          ),
        )

        root.addView(dividerView(activity, dividerColor))

        val cancelBtn = TextView(activity).apply {
          text = cancelLabel
          setTextColor(textSecondary)
          setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
          gravity = Gravity.CENTER
          minimumHeight = dp(activity, 50)
          isClickable = true
          isFocusable = true
          background = rippleDrawable(activity)
          setOnClickListener {
            finish(null)
            dialog.dismiss()
          }
        }
        root.addView(cancelBtn)

        dialog.setContentView(root)
        dialog.setOnShowListener {
          dialog.findViewById<View>(com.google.android.material.R.id.design_bottom_sheet)
            ?.setBackgroundColor(Color.TRANSPARENT)
        }
        dialog.behavior.maxHeight = maxSheetHeight
        dialog.behavior.state = BottomSheetBehavior.STATE_EXPANDED
        dialog.behavior.skipCollapsed = true
        dialog.setOnCancelListener { finish(null) }
        dialog.setOnDismissListener { finish(null) }
        dialog.show()
      } catch (err: Exception) {
        Log.e(TAG, "showActionSheet failed", err)
        finish(null)
      }
    }
    if (!posted) return null
    return try {
      latch.await()
      resultRef.get()
    } catch (_: InterruptedException) {
      Thread.currentThread().interrupt()
      null
    }
  }

  fun showConfirmDialog(activity: Activity, specJson: String): Boolean {
    if (activity.isFinishing || activity.isDestroyed) return false
    if (Looper.myLooper() == Looper.getMainLooper()) {
      Log.w(TAG, "showConfirmDialog cannot block on main thread")
      return false
    }
    val spec = runCatching { JSONObject(specJson) }.getOrNull() ?: return false
    val title = spec.optClean("title").ifEmpty { "请确认" }
    val message = spec.optClean("message")
    val confirmLabel = spec.optClean("confirmLabel").ifEmpty { "确定" }
    val cancelLabel = spec.optClean("cancelLabel").ifEmpty { "取消" }
    val danger = spec.optBoolean("danger", false)

    val latch = CountDownLatch(1)
    val resultRef = AtomicBoolean(false)
    val settled = AtomicBoolean(false)
    val finish: (Boolean) -> Unit = { accepted ->
      if (settled.compareAndSet(false, true)) {
        resultRef.set(accepted)
        latch.countDown()
      }
    }

    val posted = mainHandler.post {
      if (activity.isFinishing || activity.isDestroyed) {
        finish(false)
        return@post
      }
      try {
        val builder = MaterialAlertDialogBuilder(activity)
          .setTitle(title)
          .setMessage(message)
          .setPositiveButton(confirmLabel) { _, _ -> finish(true) }
          .setNegativeButton(cancelLabel) { _, _ -> finish(false) }
          .setOnCancelListener { finish(false) }
          .setOnDismissListener { finish(false) }
        val dialog = builder.create()
        dialog.show()
        val dark = isDark(activity)
        val accentColor = if (dark) Color.rgb(228, 226, 220) else Color.rgb(28, 27, 24)
        val errorColor = if (dark) Color.rgb(248, 113, 113) else Color.rgb(180, 35, 24)
        dialog.getButton(DialogInterface.BUTTON_POSITIVE)?.setTextColor(
          if (danger) errorColor else accentColor,
        )
      } catch (err: Exception) {
        Log.e(TAG, "showConfirmDialog failed", err)
        finish(false)
      }
    }
    if (!posted) return false
    return try {
      latch.await()
      resultRef.get()
    } catch (_: InterruptedException) {
      Thread.currentThread().interrupt()
      false
    }
  }

  private fun dividerView(context: Context, color: Int): View =
    View(context).apply {
      setBackgroundColor(color)
      alpha = 0.45f
      layoutParams = LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        1,
      )
    }

  private fun rippleDrawable(context: Context) = run {
    val out = TypedValue()
    context.theme.resolveAttribute(android.R.attr.selectableItemBackground, out, true)
    context.getDrawable(out.resourceId)
  }

  private fun attrColor(context: Context, attr: Int, fallback: Int): Int {
    val out = TypedValue()
    return if (context.theme.resolveAttribute(attr, out, true)) out.data else fallback
  }

  private fun JSONObject.optClean(key: String): String =
    if (isNull(key)) "" else optString(key, "").trim()

  private fun dp(context: Context, value: Int): Int =
    (value * context.resources.displayMetrics.density).toInt()
}
