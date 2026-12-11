package eu.aregoland.app.live

import android.content.Context
import org.webrtc.PeerConnectionFactory

/**
 * The ONE WebRTC factory of the app (6147dy): the peer links (6147g) and the
 * mesh links (the Nest line) build their peer connections from it, so the
 * library is initialised once.
 */
object RtcFactory {
    private var factory: PeerConnectionFactory? = null

    @Synchronized
    fun get(context: Context): PeerConnectionFactory = factory ?: run {
        PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(context.applicationContext).createInitializationOptions())
        PeerConnectionFactory.builder().createPeerConnectionFactory().also { factory = it }
    }
}
