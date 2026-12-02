package dk.aiagencydanmark.smsgateway

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.text.InputType
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.text.DateFormat
import java.util.Date

/**
 * One screen: pair with a code from the operator page, then leave the phone
 * on charge. The service keeps running in the background and after reboots.
 */
class MainActivity : Activity() {

    private lateinit var store: GatewayStore
    private lateinit var statusView: TextView
    private lateinit var pairSection: LinearLayout
    private lateinit var runningSection: LinearLayout
    private lateinit var codeInput: EditText
    private lateinit var nameInput: EditText
    private lateinit var endpointInput: EditText
    private lateinit var pairButton: Button
    private val handler = Handler(Looper.getMainLooper())
    private val refresher = object : Runnable {
        override fun run() {
            render()
            handler.postDelayed(this, 2_000)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = GatewayStore(this)
        setContentView(buildLayout())
        requestNeededPermissions()
        if (store.isPaired) GatewayService.start(this)
    }

    override fun onResume() {
        super.onResume()
        handler.post(refresher)
    }

    override fun onPause() {
        handler.removeCallbacks(refresher)
        super.onPause()
    }

    private fun buildLayout(): View {
        val pad = (16 * resources.displayMetrics.density).toInt()
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad, pad, pad)
        }
        root.addView(TextView(this).apply {
            text = "AAD SMS Gateway"
            textSize = 22f
        })
        root.addView(TextView(this).apply {
            text = "Denne telefon sender automatisk verificeringskoder fra AI Agency Danmarks Flexii-nummer. " +
                "Lad den stå tændt og til opladning med Flexii-SIM'et i."
            setPadding(0, pad / 2, 0, pad)
        })
        statusView = TextView(this).apply { textSize = 16f; setPadding(0, 0, 0, pad) }
        root.addView(statusView)

        pairSection = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        codeInput = EditText(this).apply {
            hint = "Parringskode (10 tegn)"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS
        }
        nameInput = EditText(this).apply {
            hint = "Navn på telefonen"
            setText("Flexii SMS-telefon")
        }
        endpointInput = EditText(this).apply {
            hint = "Server"
            setText(store.endpoint)
            textSize = 12f
        }
        pairButton = Button(this).apply { text = "Par"; setOnClickListener { pair() } }
        pairSection.addView(codeInput)
        pairSection.addView(nameInput)
        pairSection.addView(endpointInput)
        pairSection.addView(pairButton)
        root.addView(pairSection)

        runningSection = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        runningSection.addView(Button(this).apply { text = "Start igen"; setOnClickListener { GatewayService.start(this@MainActivity) } })
        runningSection.addView(Button(this).apply {
            text = "Fjern parring"
            setOnClickListener {
                GatewayService.stop(this@MainActivity)
                store.forget()
                store.status = "Ikke parret"
                render()
            }
        })
        root.addView(runningSection)

        root.addView(Button(this).apply { text = "Slå batterioptimering fra"; setOnClickListener { openBatterySettings() } })
        return ScrollView(this).apply { addView(root) }
    }

    private fun render() {
        val paired = store.isPaired
        pairSection.visibility = if (paired) View.GONE else View.VISIBLE
        runningSection.visibility = if (paired) View.VISIBLE else View.GONE
        val missing = mutableListOf<String>()
        if (checkSelfPermission(Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) missing += "SMS-tilladelse mangler"
        val power = getSystemService(PowerManager::class.java)
        if (!power.isIgnoringBatteryOptimizations(packageName)) missing += "batterioptimering er slået til"
        val updated = if (store.statusAt > 0) DateFormat.getTimeInstance().format(Date(store.statusAt)) else "–"
        statusView.text = buildString {
            append(if (paired) "Parret" else "Ikke parret")
            append("\nStatus: ").append(store.status.ifBlank { "–" }).append(" ($updated)")
            append("\nSendt: ").append(store.sentCount).append(" · Fejlet: ").append(store.failedCount)
            if (missing.isNotEmpty()) append("\n⚠ ").append(missing.joinToString(", "))
        }
    }

    private fun pair() {
        val code = codeInput.text.toString().trim()
        val name = nameInput.text.toString().trim().ifBlank { "Flexii SMS-telefon" }
        val endpoint = endpointInput.text.toString().trim()
        if (code.isBlank() || !endpoint.startsWith("https://")) {
            statusView.text = "Indtast parringskoden fra operatørsiden."
            return
        }
        pairButton.isEnabled = false
        statusView.text = "Parrer…"
        Thread {
            val result = runCatching { GatewayApi(endpoint).claim(code, name) }
            runOnUiThread {
                pairButton.isEnabled = true
                result.onSuccess { token ->
                    store.endpoint = endpoint
                    store.token = token
                    store.status = "Parret"
                    codeInput.setText("")
                    GatewayService.start(this)
                }.onFailure { error ->
                    store.status = if (error is GatewayHttpException && error.error == "pairing_invalid") {
                        "Koden er forkert eller udløbet. Lav en ny på operatørsiden."
                    } else {
                        "Parring mislykkedes: ${error.message}"
                    }
                }
                render()
            }
        }.start()
    }

    private fun requestNeededPermissions() {
        val wanted = mutableListOf(Manifest.permission.SEND_SMS)
        if (Build.VERSION.SDK_INT >= 33) wanted += Manifest.permission.POST_NOTIFICATIONS
        val missing = wanted.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (missing.isNotEmpty()) requestPermissions(missing.toTypedArray(), 1)
    }

    @Suppress("BatteryLife")
    private fun openBatterySettings() {
        val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName"))
        runCatching { startActivity(intent) }.onFailure {
            startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        }
    }
}
