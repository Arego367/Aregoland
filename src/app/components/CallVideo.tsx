import { forwardRef, useCallback, useEffect, useRef, type VideoHTMLAttributes } from 'react';

/**
 * 6824: every picture and sound element of a call. An element that leaves the
 * page with its stream still on it keeps its player: in the Linux app
 * (WebKitGTK) the decoder, its threads, its files and the last pictures of
 * every call stayed for good. So the element lets go of its stream when it
 * goes. Who shows a stream binds it through the ref as on a plain <video>.
 */
const CallVideo = forwardRef<HTMLVideoElement, VideoHTMLAttributes<HTMLVideoElement>>(function CallVideo(props, ref) {
  const own = useRef<HTMLVideoElement | null>(null);
  const bind = useCallback((el: HTMLVideoElement | null) => {
    if (el) own.current = el; // kept past the unmount, for the release below
    if (typeof ref === 'function') ref(el);
    else if (ref) ref.current = el;
  }, [ref]);
  useEffect(() => () => {
    const el = own.current;
    // Still on the page: React's development double run, not the end.
    if (el && !el.isConnected) el.srcObject = null;
  }, []);
  return <video ref={bind} {...props} />;
});

export default CallVideo;
