import { useEffect, useRef, useState } from "react";
import { preload } from "react-dom";

/**
 * The 3D cat on the welcome screen.
 *
 * A still render shows immediately; the live WebGL scene (three.js + model, in
 * its own chunk) replaces it as soon as it is ready. If WebGL is missing or the
 * download fails, the still simply stays and the greeting is laid over it.
 */
export default function WelcomeCat({ stageRef, greeting, greetingVisible, praying }) {
  const holderRef = useRef(null);
  const sceneRef  = useRef(null);
  const [live, setLive] = useState(false);

  /* Fetch the model alongside the scene chunk instead of after it. */
  preload("/models/welcome-cat.glb", { as: "fetch", crossOrigin: "anonymous" });

  useEffect(() => {
    const abort = new AbortController();
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    import("../three/welcomeCatScene")
      .then(({ createWelcomeCat }) => {
        abort.signal.throwIfAborted();
        return createWelcomeCat(holderRef.current, { signal: abort.signal, reducedMotion });
      })
      .then((scene) => {
        if (abort.signal.aborted) {
          scene.dispose();
          return;
        }
        sceneRef.current = scene;
        setLive(true);
      })
      .catch((error) => {
        if (!abort.signal.aborted) console.warn("Welcome cat: keeping the still image.", error);
      });

    return () => {
      abort.abort();
      sceneRef.current?.dispose();
      sceneRef.current = null;
    };
  }, []);

  useEffect(() => { sceneRef.current?.setGreeting(greeting); }, [greeting, live]);
  useEffect(() => { sceneRef.current?.setGreetingVisible(greetingVisible); }, [greetingVisible, live]);
  useEffect(() => { if (!praying) sceneRef.current?.openPaws(); }, [praying, live]);

  return (
    <div
      ref={stageRef}
      className={`cs-stage${live ? " cs-live" : ""}`}
      role="img"
      aria-label="A black cat greeting you with folded paws"
    >
      <img className="cs-cat-still" src="/models/welcome-cat.webp" alt="" fetchPriority="high" />
      <div className="cs-cat-live" ref={holderRef} />
      <div className="cs-greet" style={{ opacity: greetingVisible ? 1 : 0 }}>
        <span className="cs-greet-text">{greeting.text}</span>
        <span className="cs-greet-lang">{greeting.lang}</span>
      </div>
    </div>
  );
}
