package dk.aiagencydanmark.smsgateway

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.telephony.SmsManager
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * Foreground service that long-polls the backend for verification SMS and
 * sends them over this phone's SIM (the Flexii subscription). Each result
 * (handed to the network, or the radio error) is reported back.
 */
class GatewayService : Service() {

    private lateinit var store: GatewayStore
    @Volatile private var running = false
    private var worker: Thread? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private val results = ConcurrentHashMap<String, SendResult>()
    private val latches = ConcurrentHashMap<String, CountDownLatch>()
    private val requestCodes = AtomicInteger(1)

    private data class SendResult(val sent: Boolean, val errorCode: String?)

    private val sentReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            val messageId = intent.getStringExtra(EXTRA_MESSAGE_ID) ?: return
            if (results.containsKey(messageId)) return
            val sent = resultCode == Activity.RESULT_OK
            results[messageId] = SendResult(sent, if (sent) null else smsError(resultCode))
            latches[messageId]?.countDown()
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        store = GatewayStore(this)
        createChannel()
        val filter = IntentFilter(ACTION_SMS_SENT)
        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(sentReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            @Suppress("UnspecifiedRegisterReceiverFlag")
            registerReceiver(sentReceiver, filter)
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelf()
            return START_NOT_STICKY
        }
        val notification = buildNotification("Starter…")
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
        if (!running) {
            running = true
            val power = getSystemService(Context.POWER_SERVICE) as PowerManager
            wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "aad:sms-gateway").apply {
                setReferenceCounted(false)
                acquire()
            }
            worker = Thread({ loop() }, "sms-gateway").apply { start() }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        running = false
        worker?.interrupt()
        runCatching { unregisterReceiver(sentReceiver) }
        wakeLock?.let { if (it.isHeld) it.release() }
        super.onDestroy()
    }

    private fun loop() {
        var backoffMs = 5_000L
        while (running) {
            val token = store.token
            if (token.isNullOrBlank()) {
                setStatus("Ikke parret")
                stopSelf()
                return
            }
            val api = GatewayApi(store.endpoint)
            try {
                val messages = api.poll(token)
                setStatus("Online · venter på koder")
                backoffMs = 5_000L
                for (message in messages) {
                    val result = send(message)
                    if (result.sent) store.sentCount = store.sentCount + 1 else store.failedCount = store.failedCount + 1
                    runCatching { api.report(token, message.id, result.sent, result.errorCode) }
                    setStatus(if (result.sent) "Online · SMS sendt" else "Online · SMS fejlede (${result.errorCode})")
                }
            } catch (error: GatewayHttpException) {
                if (error.status == 401) {
                    store.forget()
                    setStatus("Parringen er fjernet. Par telefonen igen.")
                    stopSelf()
                    return
                }
                setStatus("Serverfejl (${error.status}). Prøver igen…")
                sleep(backoffMs)
                backoffMs = (backoffMs * 2).coerceAtMost(60_000L)
            } catch (error: InterruptedException) {
                return
            } catch (error: Exception) {
                setStatus("Ingen forbindelse. Prøver igen…")
                sleep(backoffMs)
                backoffMs = (backoffMs * 2).coerceAtMost(60_000L)
            }
        }
    }

    private fun send(message: OutgoingSms): SendResult {
        val latch = CountDownLatch(1)
        latches[message.id] = latch
        try {
            val intent = Intent(ACTION_SMS_SENT).setPackage(packageName).putExtra(EXTRA_MESSAGE_ID, message.id)
            val pending = PendingIntent.getBroadcast(
                this,
                requestCodes.getAndIncrement(),
                intent,
                PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE,
            )
            val sms = if (Build.VERSION.SDK_INT >= 31) {
                getSystemService(SmsManager::class.java)
            } else {
                @Suppress("DEPRECATION")
                SmsManager.getDefault()
            }
            val parts = sms.divideMessage(message.body)
            if (parts.size <= 1) {
                sms.sendTextMessage(message.to, null, message.body, pending, null)
            } else {
                // Only the first part reports; the codes fit in one SMS anyway.
                val intents = ArrayList<PendingIntent?>(parts.size).apply {
                    add(pending)
                    repeat(parts.size - 1) { add(null) }
                }
                sms.sendMultipartTextMessage(message.to, null, parts, intents, null)
            }
            if (!latch.await(60, TimeUnit.SECONDS)) return SendResult(false, "no_send_result")
            return results.remove(message.id) ?: SendResult(false, "no_send_result")
        } catch (error: SecurityException) {
            return SendResult(false, "sms_permission_missing")
        } catch (error: Exception) {
            return SendResult(false, "send_exception")
        } finally {
            latches.remove(message.id)
        }
    }

    private fun smsError(code: Int): String = when (code) {
        SmsManager.RESULT_ERROR_GENERIC_FAILURE -> "generic_failure"
        SmsManager.RESULT_ERROR_NO_SERVICE -> "no_service"
        SmsManager.RESULT_ERROR_NULL_PDU -> "null_pdu"
        SmsManager.RESULT_ERROR_RADIO_OFF -> "radio_off"
        else -> "error_$code"
    }

    private fun sleep(ms: Long) {
        try {
            Thread.sleep(ms)
        } catch (_: InterruptedException) {
            running = false
        }
    }

    private fun setStatus(text: String) {
        store.status = text
        val manager = getSystemService(NotificationManager::class.java)
        manager.notify(NOTIFICATION_ID, buildNotification(text))
    }

    private fun createChannel() {
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_ID, "SMS-gateway", NotificationManager.IMPORTANCE_LOW),
        )
    }

    private fun buildNotification(text: String): Notification {
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE,
        )
        return Notification.Builder(this, CHANNEL_ID)
            .setContentTitle("AAD SMS Gateway")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.sym_action_chat)
            .setOngoing(true)
            .setContentIntent(open)
            .build()
    }

    companion object {
        private const val CHANNEL_ID = "sms-gateway"
        private const val NOTIFICATION_ID = 1
        private const val ACTION_SMS_SENT = "dk.aiagencydanmark.smsgateway.SMS_SENT"
        private const val ACTION_STOP = "dk.aiagencydanmark.smsgateway.STOP"
        private const val EXTRA_MESSAGE_ID = "message_id"

        fun start(context: Context) {
            context.startForegroundService(Intent(context, GatewayService::class.java))
        }

        fun stop(context: Context) {
            context.startService(Intent(context, GatewayService::class.java).setAction(ACTION_STOP))
        }
    }
}
