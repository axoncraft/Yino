package com.yino.mobile

import android.app.Activity
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.os.Build
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.google.android.material.bottomsheet.BottomSheetDialog
import org.json.JSONArray
import org.json.JSONObject

/**
 * 原生 4 列圆角卡片宫格底部操作单渲染器，与输入坞「+」托盘保持一致的布局与交互语言。
 */
internal object YinoNativeSheetGrid {
  private const val COLUMNS = 4

  fun buildGridRoot(
    activity: Activity,
    dialog: BottomSheetDialog,
    dark: Boolean,
    title: String,
    subtitle: String,
    badge: String,
    items: JSONArray,
    onSelect: (String?) -> Unit,
  ): View {
    val sheetBg = if (dark) Color.rgb(22, 22, 20) else Color.rgb(247, 247, 246)
    val tileBg = if (dark) Color.rgb(30, 30, 27) else Color.WHITE
    val badgeBg = if (dark) Color.rgb(36, 36, 32) else Color.rgb(238, 237, 235)
    val textPrimary = if (dark) Color.rgb(243, 241, 236) else Color.rgb(23, 22, 20)
    val textSecondary = if (dark) Color.rgb(176, 171, 161) else Color.rgb(82, 78, 73)
    val borderColor = if (dark) Color.argb(22, 243, 241, 236) else Color.argb(20, 23, 22, 20)
    val dividerColor = if (dark) Color.argb(56, 243, 241, 236) else Color.argb(32, 23, 22, 20)
    val rippleColor = if (dark) Color.argb(36, 243, 241, 236) else Color.argb(22, 23, 22, 20)
    val errorColor = if (dark) Color.rgb(248, 113, 113) else Color.rgb(180, 35, 24)

    val topRadius = dp(activity, 20).toFloat()
    val root = LinearLayout(activity).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(0, dp(activity, 10), 0, dp(activity, 18))
      background = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        setColor(sheetBg)
        cornerRadii = floatArrayOf(
          topRadius, topRadius, topRadius, topRadius,
          0f, 0f, 0f, 0f,
        )
      }
    }

    ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
      view.setPadding(0, dp(activity, 10), 0, dp(activity, 18) + bars.bottom)
      insets
    }

    // 顶部拖把条
    root.addView(
      View(activity).apply {
        background = GradientDrawable().apply {
          shape = GradientDrawable.RECTANGLE
          cornerRadius = dp(activity, 2).toFloat()
          setColor(dividerColor)
        }
      },
      LinearLayout.LayoutParams(dp(activity, 36), dp(activity, 4)).apply {
        gravity = Gravity.CENTER_HORIZONTAL
        bottomMargin = dp(activity, 10)
      },
    )

    // 紧凑文件头：类型角标 + 文件名/体积 + 关闭键
    val header = LinearLayout(activity).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(activity, 16), dp(activity, 2), dp(activity, 8), dp(activity, 12))
    }

    val badgeView = TextView(activity).apply {
      text = badge.ifEmpty { "文件" }.take(4).uppercase()
      setTextColor(textPrimary)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 10f)
      typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
      gravity = Gravity.CENTER
      maxLines = 1
      background = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = dp(activity, 10).toFloat()
        setColor(badgeBg)
        setStroke(1, borderColor)
      }
    }
    header.addView(
      badgeView,
      LinearLayout.LayoutParams(dp(activity, 40), dp(activity, 40)).apply {
        marginEnd = dp(activity, 12)
      },
    )

    val titleCol = LinearLayout(activity).apply {
      orientation = LinearLayout.VERTICAL
    }
    titleCol.addView(
      TextView(activity).apply {
        text = title
        setTextColor(textPrimary)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
        typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        maxLines = 1
        ellipsize = TextUtils.TruncateAt.MIDDLE
      },
    )
    if (subtitle.isNotEmpty()) {
      titleCol.addView(
        TextView(activity).apply {
          text = subtitle
          setTextColor(textSecondary)
          setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
          maxLines = 1
          ellipsize = TextUtils.TruncateAt.END
          setPadding(0, dp(activity, 2), 0, 0)
        },
      )
    }
    header.addView(
      titleCol,
      LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f),
    )

    val closeSize = dp(activity, 44)
    val closeBtn = ImageView(activity).apply {
      setImageResource(R.drawable.ic_sheet_close)
      imageTintList = ColorStateList.valueOf(textSecondary)
      scaleType = ImageView.ScaleType.CENTER_INSIDE
      val pad = dp(activity, 11)
      setPadding(pad, pad, pad, pad)
      contentDescription = "关闭"
      isClickable = true
      isFocusable = true
      background = RippleDrawable(
        ColorStateList.valueOf(rippleColor),
        null,
        GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(Color.WHITE) },
      )
      setOnClickListener {
        onSelect(null)
        dialog.dismiss()
      }
    }
    header.addView(closeBtn, LinearLayout.LayoutParams(closeSize, closeSize))
    root.addView(header)

    // 4 列圆角卡片宫格
    val validItems = mutableListOf<JSONObject>()
    for (index in 0 until items.length()) {
      val item = items.optJSONObject(index) ?: continue
      val id = item.optString("id", "").trim()
      val label = item.optString("label", "").trim()
      if (id.isNotEmpty() && label.isNotEmpty()) {
        validItems.add(item)
      }
    }

    val gridContainer = LinearLayout(activity).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(activity, 14), dp(activity, 2), dp(activity, 14), dp(activity, 4))
    }

    val tileGap = dp(activity, 10)
    val tileRadius = dp(activity, 16).toFloat()
    val rows = validItems.chunked(COLUMNS)
    rows.forEachIndexed { rowIndex, rowItems ->
      val rowLayout = LinearLayout(activity).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
      }
      for (col in 0 until COLUMNS) {
        val lp = LinearLayout.LayoutParams(0, dp(activity, 82), 1f).apply {
          if (col > 0) marginStart = tileGap
        }
        val item = rowItems.getOrNull(col)
        if (item == null) {
          rowLayout.addView(View(activity), lp)
          continue
        }
        val id = item.optString("id", "").trim()
        val label = item.optString("label", "").trim()
        val iconKey = item.optString("icon", "").trim()
        val danger = item.optBoolean("danger", false)
        val disabled = item.optBoolean("disabled", false)

        val tile = LinearLayout(activity).apply {
          orientation = LinearLayout.VERTICAL
          gravity = Gravity.CENTER
          setPadding(dp(activity, 6), dp(activity, 10), dp(activity, 6), dp(activity, 10))
          isClickable = !disabled
          isFocusable = !disabled
          alpha = if (disabled) 0.45f else 1f
          if (!dark) elevation = dp(activity, 1).toFloat()
          val shapeDrawable = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = tileRadius
            setColor(tileBg)
            setStroke(1, borderColor)
          }
          val maskDrawable = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = tileRadius
            setColor(Color.WHITE)
          }
          background = RippleDrawable(ColorStateList.valueOf(rippleColor), shapeDrawable, maskDrawable)
          if (!disabled) {
            setOnTouchListener { view, event ->
              when (event.actionMasked) {
                MotionEvent.ACTION_DOWN ->
                  view.animate().scaleX(0.95f).scaleY(0.95f).setDuration(80).start()
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL ->
                  view.animate().scaleX(1f).scaleY(1f).setDuration(120).start()
              }
              false
            }
            setOnClickListener { view ->
              val haptic = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                HapticFeedbackConstants.CLOCK_TICK
              } else {
                HapticFeedbackConstants.KEYBOARD_TAP
              }
              view.performHapticFeedback(haptic)
              onSelect(id)
              dialog.dismiss()
            }
          }
        }

        val iconView = ImageView(activity).apply {
          setImageResource(resolveIconRes(iconKey))
          imageTintList = ColorStateList.valueOf(if (danger) errorColor else textPrimary)
          scaleType = ImageView.ScaleType.FIT_CENTER
        }
        tile.addView(
          iconView,
          LinearLayout.LayoutParams(dp(activity, 24), dp(activity, 24)).apply {
            bottomMargin = dp(activity, 8)
          },
        )

        tile.addView(
          TextView(activity).apply {
            text = label
            setTextColor(if (danger) errorColor else textSecondary)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.NORMAL)
            gravity = Gravity.CENTER
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
          },
        )

        rowLayout.addView(tile, lp)
      }
      gridContainer.addView(
        rowLayout,
        LinearLayout.LayoutParams(
          ViewGroup.LayoutParams.MATCH_PARENT,
          ViewGroup.LayoutParams.WRAP_CONTENT,
        ).apply {
          if (rowIndex > 0) topMargin = tileGap
        },
      )
    }

    root.addView(gridContainer)
    return root
  }

  private fun resolveIconRes(key: String): Int = when (key) {
    "install" -> R.drawable.ic_sheet_install
    "read" -> R.drawable.ic_sheet_read
    "preview" -> R.drawable.ic_sheet_preview
    "open_external" -> R.drawable.ic_sheet_open_external
    "share" -> R.drawable.ic_sheet_share
    "download" -> R.drawable.ic_sheet_download
    "refresh" -> R.drawable.ic_sheet_refresh
    "trash" -> R.drawable.ic_sheet_trash
    "qr" -> R.drawable.ic_sheet_qr
    else -> R.drawable.ic_sheet_file
  }

  private fun dp(context: Context, value: Int): Int =
    (value * context.resources.displayMetrics.density).toInt()
}
