package dk.aiagencydanmark.smsgateway

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

class GatewayHttpException(val status: Int, val error: String) : Exception("HTTP $status $error")

/** Minimal JSON-over-HTTPS client for the sms-gateway edge function. */
class GatewayApi(private val endpoint: String) {

    fun post(body: JSONObject, token: String?, readTimeoutMs: Int = 20_000): JSONObject {
        val connection = URL(endpoint).openConnection() as HttpURLConnection
        try {
            connection.requestMethod = "POST"
            connection.connectTimeout = 15_000
            connection.readTimeout = readTimeoutMs
            connection.doOutput = true
            connection.setRequestProperty("Content-Type", "application/json")
            if (!token.isNullOrBlank()) connection.setRequestProperty("Authorization", "Bearer $token")
            connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: "{}"
            val json = runCatching { JSONObject(text) }.getOrDefault(JSONObject())
            if (status !in 200..299) throw GatewayHttpException(status, json.optString("error", "http_error"))
            return json
        } finally {
            connection.disconnect()
        }
    }

    fun claim(pairingCode: String, displayName: String): String {
        val response = post(
            JSONObject()
                .put("action", "claim")
                .put("pairing_code", pairingCode)
                .put("display_name", displayName)
                .put("app_version", BuildConfig.VERSION_NAME),
            token = null,
        )
        return response.getString("gateway_token")
    }

    /** Long-poll: the server holds the request for up to ~25 s while nothing is queued. */
    fun poll(token: String): List<OutgoingSms> {
        val response = post(
            JSONObject().put("action", "poll").put("app_version", BuildConfig.VERSION_NAME),
            token,
            readTimeoutMs = 45_000,
        )
        val array = response.optJSONArray("messages") ?: return emptyList()
        return (0 until array.length()).map { index ->
            val item = array.getJSONObject(index)
            OutgoingSms(item.getString("id"), item.getString("to"), item.getString("body"))
        }
    }

    fun report(token: String, messageId: String, sent: Boolean, errorCode: String?) {
        val body = JSONObject()
            .put("action", "report")
            .put("message_id", messageId)
            .put("result", if (sent) "sent" else "failed")
        if (errorCode != null) body.put("error_code", errorCode)
        post(body, token)
    }
}

data class OutgoingSms(val id: String, val to: String, val body: String)
