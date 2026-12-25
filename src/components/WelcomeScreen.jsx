import { useEffect, useRef, useState } from "react";
import WelcomeCat from "./WelcomeCat";

const GREETINGS = [
  { text: "नमस्ते",    lang: "Nepali"   },
  { text: "प्रणाम",    lang: "Maithili" },
  { text: "Hello",     lang: "English"  },
  { text: "Bonjour",   lang: "French"   },
  { text: "こんにちは",  lang: "Japanese" },
];

const GREET_DURATION = 680;
const GREET_FADE     = 200;
const INK_START_AT   = GREETINGS.length * (GREET_DURATION + GREET_FADE) + 300;
const INK_FLOOD_DUR  = 900;
const INK_HOLD       = 280;
const INK_CLEAR_DUR  = 750;

const NOTIFY_AT = INK_START_AT + INK_FLOOD_DUR + INK_HOLD;
const DONE_AT   = NOTIFY_AT + INK_CLEAR_DUR;

export default function CatSplash({ onDone }) {
  const [greetIndex, setGreetIndex]     = useState(0);
  const [greetOpacity, setGreetOpacity] = useState(1);
  const [inkPhase, setInkPhase]         = useState("idle");
  const [prayPhase, setPrayPhase]       = useState("praying");
  const [done, setDone]                 = useState(false);

  const canvasRef = useRef(null);
  const catRef    = useRef(null);
  const timers    = useRef([]);
  const animRef   = useRef(null);
  const blobsRef  = useRef(null);
  const dripsRef  = useRef(null);

  const t = (fn, ms) => {
    const id = setTimeout(fn, ms);
    timers.current.push(id);
  };

  /* ── Canvas blob/drip setup on flood ── */
  useEffect(() => {
    if (inkPhase !== "flood") return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    canvas.width  = window.innerWidth;
    canvas.height = window.innerHeight;
    const W = canvas.width, H = canvas.height;

    let cx = W / 2, cy = H / 2;
    if (catRef.current) {
      const box = catRef.current.getBoundingClientRect();
      cx = box.left + box.width  / 2;
      cy = box.top  + box.height / 2 - 10;
    }

    blobsRef.current = Array.from({ length: 24 }, (_, i) => {
      const angle = (i / 24) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
      return {
        x: cx + (Math.random()-0.5)*40, y: cy + (Math.random()-0.5)*40,
        r: 18 + Math.random()*28,
        vx: Math.cos(angle)*(0.8+Math.random()*0.5),
        vy: Math.sin(angle)*(0.8+Math.random()*0.5),
        growth: 4.5 + Math.random()*3.5,
        maxR: Math.max(W,H)*(1.1+Math.random()*0.4),
      };
    });

    dripsRef.current = Array.from({ length: 12 }, () => ({
      x: cx+(Math.random()-0.5)*180, y: cy+40+Math.random()*30,
      w: 4+Math.random()*8, speed: 3.5+Math.random()*4,
      len: 0, maxLen: H*(0.5+Math.random()*0.5),
    }));
  }, [inkPhase]);

  /* ── Canvas draw loop ── */
  useEffect(() => {
    if (inkPhase === "idle" || inkPhase === "done") return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const W = canvas.width, H = canvas.height;
    let startTime = null;

    const draw = (ts) => {
      if (!startTime) startTime = ts;
      const elapsed = ts - startTime;
      ctx.clearRect(0, 0, W, H);

      if (inkPhase === "flood") {
        const prog = Math.min(elapsed / INK_FLOOD_DUR, 1);

        (dripsRef.current || []).forEach(d => {
          d.len = Math.min(d.len + d.speed * prog * 4, d.maxLen);
          const grad = ctx.createLinearGradient(d.x, d.y, d.x, d.y + d.len);
          grad.addColorStop(0,   "#0a0a0f");
          grad.addColorStop(0.6, "rgba(10,10,15,0.88)");
          grad.addColorStop(1,   "rgba(10,10,15,0)");
          ctx.beginPath();
          ctx.moveTo(d.x - d.w/2, d.y);
          ctx.bezierCurveTo(
            d.x - d.w/2 + Math.sin(elapsed*0.003+d.x)*4, d.y+d.len*0.4,
            d.x + d.w/2 + Math.sin(elapsed*0.004+d.x)*4, d.y+d.len*0.7,
            d.x + d.w/2, d.y+d.len
          );
          ctx.bezierCurveTo(d.x+d.w/2, d.y+d.len, d.x-d.w/2, d.y+d.len, d.x-d.w/2, d.y);
          ctx.fillStyle = grad;
          ctx.fill();
        });

        (blobsRef.current || []).forEach(b => {
          b.x += b.vx * prog * 8;
          b.y += b.vy * prog * 7;
          b.r  = Math.min(b.r + b.growth * prog * 4.2, b.maxR);
          const g = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, b.r);
          g.addColorStop(0,   "#0a0a0f");
          g.addColorStop(0.7, "rgba(10,10,15,0.98)");
          g.addColorStop(0.9, "rgba(10,10,15,0.75)");
          g.addColorStop(1,   "rgba(10,10,15,0)");
          ctx.beginPath();
          ctx.arc(b.x, b.y, b.r, 0, Math.PI*2);
          ctx.fillStyle = g;
          ctx.fill();
        });

      } else if (inkPhase === "hold") {
        ctx.fillStyle = "#0a0a0f";
        ctx.fillRect(0, 0, W, H);

      } else if (inkPhase === "clear") {
        const prog = Math.min(elapsed / INK_CLEAR_DUR, 1);

        /* solid dark fill */
        ctx.fillStyle = "#0a0a0f";
        ctx.fillRect(0, 0, W, H);

        /* color-dodge light leak sweep */
        const leakX = -W * 0.3 + prog * W * 1.6;
        const leakGrad = ctx.createLinearGradient(leakX - 120, 0, leakX + 120, 0);
        leakGrad.addColorStop(0,   "rgba(255,255,255,0)");
        leakGrad.addColorStop(0.4, `rgba(180,160,255,${Math.sin(prog * Math.PI) * 0.22})`);
        leakGrad.addColorStop(0.5, `rgba(255,255,255,${Math.sin(prog * Math.PI) * 0.18})`);
        leakGrad.addColorStop(0.6, `rgba(100,200,255,${Math.sin(prog * Math.PI) * 0.14})`);
        leakGrad.addColorStop(1,   "rgba(255,255,255,0)");
        ctx.globalCompositeOperation = "color-dodge";
        ctx.fillStyle = leakGrad;
        ctx.fillRect(0, 0, W, H);
        ctx.globalCompositeOperation = "source-over";

        /* fade out entire canvas */
        ctx.globalAlpha = 1 - prog;
        ctx.fillStyle   = "#0a0a0f";
        ctx.fillRect(0, 0, W, H);
        ctx.globalAlpha = 1;
      }

      if (inkPhase !== "done") {
        animRef.current = requestAnimationFrame(draw);
      }
    };

    animRef.current = requestAnimationFrame(draw);
    return () => { if (animRef.current) cancelAnimationFrame(animRef.current); };
  }, [inkPhase]);

  /* ── Timeline ── */
  useEffect(() => {
    GREETINGS.forEach((_, i) => {
      if (i === 0) return;
      const base = i * (GREET_DURATION + GREET_FADE);
      t(() => setGreetOpacity(0), base - GREET_FADE);
      t(() => { setGreetIndex(i); setGreetOpacity(1); }, base);
    });

    t(() => setGreetOpacity(0),         INK_START_AT - GREET_FADE - 100);
    t(() => setPrayPhase("retracting"), INK_START_AT - 320);
    t(() => setInkPhase("flood"),       INK_START_AT);
    t(() => setInkPhase("hold"),        INK_START_AT + INK_FLOOD_DUR);
    t(() => setInkPhase("clear"),       INK_START_AT + INK_FLOOD_DUR + INK_HOLD);
    t(() => { if (onDone) onDone(); },  NOTIFY_AT);
    t(() => setInkPhase("done"),        DONE_AT - 20);
    t(() => setDone(true),              DONE_AT + 150);

    return () => timers.current.forEach(clearTimeout);
  }, [onDone]);

  if (done) return null;

  const catFading = inkPhase !== "idle" && inkPhase !== "flood";

  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@300;400&family=Inter:wght@300;400;500;700;800&family=JetBrains+Mono:wght@400;500&display=swap');

        .cs-root {
          position: fixed;
          inset: 0;
          z-index: 9999;
          background-color: #ffffff;
          background-image:
            linear-gradient(to right, rgba(0,52,110,0.032) 1px, transparent 1px),
            linear-gradient(to bottom, rgba(0,52,110,0.032) 1px, transparent 1px);
          background-size: 64px 64px;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          overflow: hidden;
          opacity: ${inkPhase === "done" ? 0 : 1};
          transition: opacity 260ms cubic-bezier(0.25,1,0.5,1);
          pointer-events: ${inkPhase === "clear" || inkPhase === "done" ? "none" : "auto"};
        }

        /* ── Main Ambient Background Purple Aura ── */
        .cs-glow-back {
          position: absolute;
          width: 560px;
          height: 560px;
          top: 50%; left: 50%;
          transform: translate(-50%, -50%);
          background: radial-gradient(circle at center, 
            rgba(147, 51, 234, 0.20) 0%,   
            rgba(107, 33, 168, 0.09) 48%,  
            rgba(255, 255, 255, 0) 72%
          );
          filter: blur(24px);
          pointer-events: none;
          z-index: 1;
          animation: csBackGlowPulse 4s ease-in-out infinite;
          transition: opacity 300ms ease;
        }
        @keyframes csBackGlowPulse {
          0%, 100% { transform: translate(-50%, -50%) scale(1); opacity: 1; }
          50%      { transform: translate(-50%, -50%) scale(1.08); opacity: 0.85; }
        }

        /* ── Tight irregular paw-spot purple glow ── */
        .cs-glow-paw {
          position: absolute;
          width: 155px;
          height: 125px;
          top: 50%; left: 50%;
          transform: translate(-50%, -68%);
          background: radial-gradient(ellipse at 50% 60%,
            rgba(147, 51, 234, 0.75) 0%,   
            rgba(124, 58, 237, 0.45) 40%,  
            rgba(168, 85, 247, 0.18) 68%,  
            transparent 100%
          );
          filter: blur(16px);
          pointer-events: none;
          z-index: 1;
          animation: csPawGlow 2.8s ease-in-out infinite;
          border-radius: 68% 32% 55% 45% / 40% 58% 42% 60%;
          transition: opacity 240ms ease-in;
        }
        @keyframes csPawGlow {
          0%   { border-radius: 68% 32% 55% 45% / 40% 58% 42% 60%; transform: translate(-50%,-66%) scale(1)    rotate(0deg);  opacity: 0.9; }
          33%  { border-radius: 45% 55% 70% 30% / 55% 35% 65% 45%; transform: translate(-50%,-66%) scale(1.08) rotate(-6deg); opacity: 1;   }
          66%  { border-radius: 60% 40% 38% 62% / 48% 66% 34% 52%; transform: translate(-50%,-66%) scale(0.94) rotate(5deg);  opacity: 0.85;}
          100% { border-radius: 68% 32% 55% 45% / 40% 58% 42% 60%; transform: translate(-50%,-66%) scale(1)    rotate(0deg);  opacity: 0.9; }
        }

        .cs-canvas {
          position: absolute;
          inset: 0;
          pointer-events: none;
          z-index: 3;
        }

        /* ── Stage Size ── */
        .cs-stage {
          position: relative;
          z-index: 2;
          width: min(375px, 82vw);
          aspect-ratio: 220 / 270;
          opacity: ${catFading ? 0 : 1};
          transition: opacity 360ms ease-in;
        }

        /* ── Centered Modern Branding Stack Container ── */
        .cs-terminal-layout {
          margin-top: 28px;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          text-align: center;
          z-index: 2;
          opacity: ${catFading ? 0 : 1};
          transition: opacity 300ms ease-in;
          pointer-events: none;
        }

        /* Left-to-Right Reveal Animation Stack for Title */
        .cs-title-name {
          font-family: 'Inter', sans-serif;
          font-size: 38px;
          font-weight: 800;
          text-transform: uppercase;
          letter-spacing: 0.08em;
          color: #121824;
          line-height: 1.1;
          margin: 0 0 10px 0;
          white-space: nowrap;
          
          /* Masking/Clipping for clean horizontal sliding curtain look */
          clip-path: polygon(0 0, 0 0, 0 100%, 0% 100%);
          animation: csRevealLeftRight 2s cubic-bezier(0.25, 1, 0.5, 1) forwards 250ms;
        }

        /* Status label typography matching reference layout details */
        .cs-sub-status {
          font-family: 'JetBrains Mono', monospace;
          font-size: 11px;
          font-weight: 500;
          text-transform: uppercase;
          letter-spacing: 0.28em;
          color: #a855f7;
          margin-bottom: 12px;
          display: inline-block;
          overflow: hidden;
          white-space: nowrap;
          border-right: 2px solid #9333ea;
          width: 0;
          animation: 
            csTypeReveal 1.2s cubic-bezier(0.4, 0, 0.2, 1) forwards 450ms,
            csCursorBlink 0.8s step-end infinite;
        }

        /* Loading tracker structure container */
        .cs-loading-wrapper {
          width: 240px;
          height: 2px;
          background-color: rgba(226, 232, 240, 0.9);
          border-radius: 4px;
          overflow: hidden;
          opacity: 0;
          animation: csFadeSimple 0.4s ease forwards 400ms;
        }

        /* Progress line tracked directly to match exactly with INK_START_AT */
        .cs-loading-bar {
          height: 100%;
          width: 0%;
          background: linear-gradient(90deg, #9333ea, #c084fc);
          border-radius: 4px;
          animation: csLoadProgress ${INK_START_AT}ms cubic-bezier(0.4, 0, 0.2, 1) forwards;
        }

        /* Left to Right clip path translation sequence */
        @keyframes csRevealLeftRight {
          from { clip-path: polygon(0 0, 0 0, 0 100%, 0 100%); }
          to   { clip-path: polygon(0 0, 100% 0, 100% 100%, 0 100%); }
        }

        @keyframes csFadeSimple {
          to { opacity: 1; }
        }

        @keyframes csTypeReveal {
          from { width: 0; }
          to   { width: 100%; }
        }

        @keyframes csCursorBlink {
          from, to { border-color: transparent; }
          50%      { border-color: #9333ea; }
        }

        @keyframes csLoadProgress {
          0%   { width: 0%; }
          25%  { width: 18%; }
          60%  { width: 55%; }
          85%  { width: 92%; }
          100% { width: 100%; }
        }

        /* ── 3D cat: still render underneath, live canvas on top ── */
        .cs-cat-still,
        .cs-cat-live,
        .cs-cat-live canvas {
          position: absolute;
          inset: 0;
          display: block;
          width: 100%;
          height: 100%;
        }
        .cs-cat-still { transition: opacity 120ms linear 180ms; }
        .cs-cat-live  { opacity: 0; transition: opacity 180ms linear; }
        .cs-live .cs-cat-live  { opacity: 1; }
        .cs-live .cs-cat-still { opacity: 0; }

        /* Greeting over the still; the live scene projects its own onto the fur */
        .cs-greet {
          position: absolute;
          left: 43%;
          top: 76.6%;
          transform: translate(-50%, -50%);
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 5px;
          color: #efe9ff;
          white-space: nowrap;
          transition: opacity ${GREET_FADE}ms ease;
        }
        .cs-live .cs-greet { visibility: hidden; }
        .cs-greet-text {
          font-family: 'Cormorant Garamond', 'Noto Serif Devanagari', 'Noto Serif JP', serif;
          font-size: 30px;
          font-weight: 600;
          line-height: 1.1;
        }
        .cs-greet-lang {
          font-family: 'Inter', sans-serif;
          font-size: 9px;
          font-weight: 600;
          letter-spacing: 0.18em;
          text-transform: uppercase;
          opacity: 0.8;
        }
      `}</style>

      <div className="cs-root">
        {/* Main Ambient Background Purple Aura */}
        <div 
          className="cs-glow-back" 
          style={{ opacity: inkPhase !== "idle" ? 0 : 1 }} 
        />

        {/* Tight irregular paw-spot glow */}
        <div
          className="cs-glow-paw"
          style={{ opacity: prayPhase === "retracting" ? 0 : 1 }}
        />

        <canvas className="cs-canvas" ref={canvasRef} />

        <WelcomeCat
          stageRef={catRef}
          greeting={GREETINGS[greetIndex]}
          greetingVisible={greetOpacity === 1}
          praying={prayPhase === "praying"}
        />

        {/* ── Typography and Progress UI Stack ── */}
        <div className="cs-terminal-layout">
          {/* Enhanced Bold Heading with Left-to-Right Reveal */}
          <h1 className="cs-title-name">Tushar Parihast</h1>
          
          {/* Status Context Subtitle */}
          <span className="cs-sub-status">initializing...</span>
          
          {/* Flawlessly Synced Progress Loading Tracker */}
          <div className="cs-loading-wrapper">
            <div className="cs-loading-bar" />
          </div>
        </div>
      </div>
    </>
  );
}