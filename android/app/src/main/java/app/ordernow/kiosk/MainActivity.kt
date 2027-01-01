package app.ordernow.kiosk

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.MotionEvent
import android.view.WindowManager
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ImageView
import androidx.activity.ComponentActivity
import androidx.activity.addCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts.RequestMultiplePermissions
import androidx.core.content.ContextCompat
import androidx.core.net.toUri
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject

// 같은 매장 안의 http 서버(시험용)에 붙을 때는 화면도 http 로 연다. https 화면에서는 웹뷰가 http 사진을 막는다.
// localhost 는 http 여도 보안 연결로 쳐서 카메라와 서명 키를 쓸 수 있다.
private const val SECURE = "https://appassets.androidplatform.net"
private const val NEARBY = "http://localhost"
private const val SETTINGS_HOLD_MS = 3000L
private const val WAITING = "waiting"

/** 화면이 쓰겠다고 하는 것과 그것에 필요한 허락 */
private val PARTS = mapOf(
    PermissionRequest.RESOURCE_VIDEO_CAPTURE to Manifest.permission.CAMERA,
    PermissionRequest.RESOURCE_AUDIO_CAPTURE to Manifest.permission.RECORD_AUDIO,
)

/** 키오스크 화면 하나. 앱에 실은 웹 화면을 보안 연결로 띄운다. */
class MainActivity : ComponentActivity() {
    private lateinit var frame: FrameLayout
    private lateinit var nfc: Nfc
    private var web: WebView? = null
    private var openedWith: String? = null
    private var origin = SECURE
    private var asking: PermissionRequest? = null
    private val main = Handler(Looper.getMainLooper())
    private val openSettings = Runnable { startActivity(Intent(this, SettingsActivity::class.java)) }
    private val askPart = registerForActivityResult(RequestMultiplePermissions()) { answerPart() }

    // 기기를 놓는 직원이 처음 켤 때 한 번에 답한다. 손님 앞에서 갑자기 묻지 않는다.
    private var waiting = false
    private var tries = 0
    private val askFirst = registerForActivityResult(RequestMultiplePermissions()) { answers ->
        waiting = false
        // 창이 떠 있을 때 앱을 또 켜면 답 없이 닫힌다. 답한 것으로 치지 않고 다시 묻는다.
        if (answers.isEmpty() && tries < 3) ask() else {
            if (answers.isNotEmpty()) Settings(this).asked = true
            open()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        window.attributes = window.attributes.apply {
            layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
        // 손님이 뒤로 가기로 화면을 나가지 못하게 한다.
        onBackPressedDispatcher.addCallback(this) {}
        // 웹 화면 아래에 깔린 시작 화면. 웹이 첫 그림을 그리기 전에만 보인다.
        frame = FrameLayout(this).apply { addView(ImageView(context).apply { setImageResource(R.drawable.boot) }) }
        setContentView(frame)
        nfc = Nfc(this).also { it.start() }
        waiting = savedInstanceState?.getBoolean(WAITING) == true
        if (!waiting) ask()
    }

    /** 처음 켰으면 권한부터 묻고, 아니면 바로 화면을 연다 */
    private fun ask() {
        val missing = PARTS.values.filterNot(::allowed)
        if (Settings(this).asked || missing.isEmpty()) return open()
        tries++
        waiting = true
        askFirst.launch(missing.toTypedArray())
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putBoolean(WAITING, waiting)
    }

    private fun allowed(permission: String) = ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED

    override fun onResume() {
        super.onResume()
        nfc.front()
        // 설정에서 서버 주소를 바꾸고 돌아왔으면 새로 띄운다.
        if (web != null && openedWith != Settings(this).server) open()
    }

    override fun onPause() {
        nfc.back()
        super.onPause()
    }

    override fun onDestroy() {
        nfc.stop()
        close()
        super.onDestroy()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (!hasFocus) return
        WindowCompat.getInsetsController(window, frame).apply {
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            hide(WindowInsetsCompat.Type.systemBars())
        }
    }

    /** 세 손가락으로 3초 누르면 설정이 열린다. 손님이 우연히 하기 어려운 손짓이다. */
    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_POINTER_DOWN -> if (event.pointerCount == 3) main.postDelayed(openSettings, SETTINGS_HOLD_MS)
            MotionEvent.ACTION_POINTER_UP, MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> main.removeCallbacks(openSettings)
        }
        return super.dispatchTouchEvent(event)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun open() {
        close()
        val server = Settings(this).server
        openedWith = server
        origin = if (server.startsWith("http://")) NEARBY else SECURE
        val files = WebViewAssetLoader.AssetsPathHandler(this)
        val loader = WebViewAssetLoader.Builder()
            .setDomain(origin.toUri().host!!)
            .setHttpAllowed(origin == NEARBY)
            .addPathHandler("/") { path -> files.handle("www/" + path.ifEmpty { "index.html" }) }
            .build()
        web = WebView(this).apply {
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                mediaPlaybackRequiresUserGesture = false
                allowFileAccess = false
                allowContentAccess = false
                textZoom = 100
            }
            setBackgroundColor(Color.TRANSPARENT)
            overScrollMode = WebView.OVER_SCROLL_NEVER
            isLongClickable = false
            setOnLongClickListener { true }
            webViewClient = Pages(loader)
            webChromeClient = Asks()
            if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
                WebViewCompat.addWebMessageListener(this, "OrderNowDevice", setOf(origin), Device)
            }
            if (server.isNotEmpty() && WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
                WebViewCompat.addDocumentStartJavaScript(this, "window.ORDERNOW_API_BASE = ${JSONObject.quote(server)}", setOf(origin))
            }
            WebView.setWebContentsDebuggingEnabled(applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0)
            frame.addView(this)
            loadUrl("$origin/index.html")
        }
    }

    private fun close() {
        Device.gone()
        asking = null
        web?.let {
            frame.removeView(it)
            it.destroy()
        }
        web = null
    }

    private fun ours(uri: Uri?) = uri?.let { "${it.scheme}://${it.authority}" } == origin

    private inner class Pages(private val loader: WebViewAssetLoader) : WebViewClient() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest) = loader.shouldInterceptRequest(request.url)

        // 키오스크가 다른 쪽으로 넘어가면 돌아올 길이 없다. 안에 끼운 쪽(iframe)만 둔다.
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = request.isForMainFrame && !ours(request.url)

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            close()
            main.postDelayed({ if (!isDestroyed) open() }, 1000)
            return true
        }
    }

    private inner class Asks : WebChromeClient() {
        override fun onPermissionRequest(request: PermissionRequest) {
            val missing = request.resources.mapNotNull(PARTS::get).filterNot(::allowed)
            if (!ours(request.origin) || request.resources.none(PARTS::containsKey)) return request.deny()
            asking = request
            if (missing.isEmpty()) answerPart() else askPart.launch(missing.toTypedArray())
        }

        override fun onPermissionRequestCanceled(request: PermissionRequest) {
            if (asking == request) asking = null
        }
    }

    private fun answerPart() {
        val request = asking ?: return
        asking = null
        val granted = request.resources.filter { PARTS[it]?.let(::allowed) == true }
        if (granted.isNotEmpty()) request.grant(granted.toTypedArray()) else request.deny()
    }
}
