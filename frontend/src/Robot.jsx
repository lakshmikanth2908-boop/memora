import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

const REDUCE = typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const lerp = (a, b, k) => a + (b - a) * k;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/* The robot's face is a canvas drawn every frame, then used as a texture on its screen. */
function drawFace(ctx, w, h, s) {
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(0, 0, w, h, h * 0.2);
    ctx.clip();
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, "#21405c");
    g.addColorStop(1, "#0e1c2d");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    const col = s.listen ? "#ffd27a" : "#8ff0e6";
    ctx.shadowColor = col;
    ctx.shadowBlur = h * 0.08;
    ctx.fillStyle = col;
    ctx.strokeStyle = col;

    const ew = w * 0.085 * (1 + s.wide * 0.25);
    const eh = h * 0.19 * (1 + s.wide * 0.3) * s.blink;
    for (const sx of [0.3, 0.7]) {
        ctx.beginPath();
        ctx.ellipse(w * sx + s.lx * w * 0.03, h * 0.4 + s.ly * h * 0.05, ew, Math.max(eh, h * 0.012), 0, 0, Math.PI * 2);
        ctx.fill();
    }

    const mx = w / 2, my = h * 0.74;
    ctx.lineWidth = h * 0.035;
    ctx.lineCap = "round";
    if (s.mouth > 0.03) {
        ctx.beginPath();
        ctx.ellipse(mx, my, w * 0.06, h * (0.015 + 0.07 * s.mouth), 0, 0, Math.PI * 2);
        ctx.fill();
    } else if (s.dots) {
        for (let i = 0; i < 3; i++) {
            const r = h * 0.042 * (0.65 + 0.35 * Math.sin(s.t * 5 - i * 0.9));
            ctx.beginPath();
            ctx.arc(mx + (i - 1) * w * 0.09, my, Math.max(r, 1), 0, Math.PI * 2);
            ctx.fill();
        }
    } else if (s.listen) {
        ctx.beginPath();
        ctx.ellipse(mx, my, w * 0.035, h * 0.045, 0, 0, Math.PI * 2);
        ctx.stroke();
    } else {
        ctx.beginPath();
        ctx.arc(mx, my - h * 0.09, w * 0.075, Math.PI * 0.2, Math.PI * 0.8);
        ctx.stroke();
    }

    ctx.shadowBlur = 0;
    ctx.fillStyle = "rgba(255,150,130,0.32)";
    for (const sx of [0.14, 0.86]) {
        ctx.beginPath();
        ctx.ellipse(w * sx, h * 0.66, w * 0.05, h * 0.05, 0, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.restore();
}

export default function Robot({ mode }) {
    const wrap = useRef(null);
    const modeRef = useRef(mode);
    const [failed, setFailed] = useState(false);
    // ?robot=speaking (or thinking, listening, looking) in the URL forces an expression, handy for screenshots and slides.
    const forced = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("robot") : null;
    modeRef.current = forced || mode;

    useEffect(() => {
        const el = wrap.current;
        let renderer;
        try {
            renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        } catch {
            setFailed(true);
            return;
        }
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.domElement.style.cssText = "width:100%;height:100%;display:block";
        el.appendChild(renderer.domElement);

        const scene = new THREE.Scene();
        const pmrem = new THREE.PMREMGenerator(renderer);
        scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
        scene.environmentIntensity = 0.85;
        const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 50);
        camera.position.set(0, 0.3, 7.4);
        camera.lookAt(0, -0.3, 0);
        const key = new THREE.DirectionalLight(0xffffff, 1.5);
        key.position.set(3, 5, 6);
        const rim = new THREE.DirectionalLight(0x7fe3da, 1.4);
        rim.position.set(-4, 2, -3);
        scene.add(key, rim);

        // ---- materials
        const shell = new THREE.MeshPhysicalMaterial({ color: 0xf3f7f8, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.15 });
        const teal = new THREE.MeshPhysicalMaterial({ color: 0x2f8f8b, roughness: 0.35, clearcoat: 0.6 });
        const dark = new THREE.MeshStandardMaterial({ color: 0x0f1e30, roughness: 0.35, metalness: 0.2 });
        const gold = new THREE.MeshStandardMaterial({ color: 0xf2b84b, emissive: 0xf2b84b, emissiveIntensity: 0.6, roughness: 0.3 });
        const glow = new THREE.MeshBasicMaterial({ color: 0x8ff0e6, toneMapped: false });
        const glowSoft = new THREE.MeshBasicMaterial({ color: 0x8ff0e6, transparent: true, opacity: 0.35, toneMapped: false });

        // ---- robot
        const robot = new THREE.Group();
        scene.add(robot);
        const add = (geo, mat, parent = robot) => { const m = new THREE.Mesh(geo, mat); parent.add(m); return m; };

        const body = add(new RoundedBoxGeometry(1.2, 1.05, 1.0, 5, 0.4), shell);
        body.position.y = -0.95;
        const belly = add(new THREE.SphereGeometry(0.15, 24, 16), glow, body);
        belly.position.set(0, 0.05, 0.48);
        belly.scale.z = 0.35;
        add(new THREE.CylinderGeometry(0.2, 0.24, 0.35, 24), dark).position.y = -0.32;

        const head = new THREE.Group();
        head.position.y = 0.55;
        robot.add(head);
        add(new RoundedBoxGeometry(2.0, 1.45, 1.4, 6, 0.42), shell, head);
        add(new RoundedBoxGeometry(1.6, 1.02, 0.2, 4, 0.3), dark, head).position.set(0, 0, 0.62);

        const faceCanvas = document.createElement("canvas");
        faceCanvas.width = 512;
        faceCanvas.height = 320;
        const fctx = faceCanvas.getContext("2d");
        const tex = new THREE.CanvasTexture(faceCanvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        const screenMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, toneMapped: false });
        add(new THREE.PlaneGeometry(1.46, 0.9), screenMat, head).position.set(0, 0, 0.725);

        const earMat = new THREE.MeshStandardMaterial({ color: 0xf2b84b, roughness: 0.4 });
        for (const sx of [-1, 1]) {
            const ear = add(new THREE.CylinderGeometry(0.26, 0.26, 0.2, 32), teal, head);
            ear.rotation.z = Math.PI / 2;
            ear.position.set(sx * 1.06, 0, 0);
            const cap = add(new THREE.CylinderGeometry(0.14, 0.14, 0.22, 24), earMat, head);
            cap.rotation.z = Math.PI / 2;
            cap.position.set(sx * 1.06, 0, 0);
        }
        add(new THREE.CylinderGeometry(0.035, 0.035, 0.4, 12), dark, head).position.y = 0.9;
        const tip = add(new THREE.SphereGeometry(0.13, 24, 16), gold, head);
        tip.position.y = 1.12;

        const arms = [-1, 1].map((sx) => {
            const pivot = new THREE.Group();
            pivot.position.set(sx * 0.78, -0.68, 0);
            robot.add(pivot);
            add(new THREE.CapsuleGeometry(0.13, 0.4, 8, 16), teal, pivot).position.y = -0.3;
            add(new THREE.SphereGeometry(0.16, 20, 16), shell, pivot).position.y = -0.62;
            return pivot;
        });

        const ring = add(new THREE.TorusGeometry(0.42, 0.07, 16, 48), glow);
        ring.rotation.x = Math.PI / 2;
        ring.position.y = -1.6;
        const underGlow = add(new THREE.CircleGeometry(0.4, 32), glowSoft);
        underGlow.rotation.x = -Math.PI / 2;
        underGlow.position.y = -1.63;

        // ---- soft blob shadow on the "floor"
        const sc = document.createElement("canvas");
        sc.width = sc.height = 128;
        const sctx = sc.getContext("2d");
        const rg = sctx.createRadialGradient(64, 64, 4, 64, 64, 62);
        rg.addColorStop(0, "rgba(22,41,61,0.42)");
        rg.addColorStop(1, "rgba(22,41,61,0)");
        sctx.fillStyle = rg;
        sctx.fillRect(0, 0, 128, 128);
        const shadow = new THREE.Mesh(
            new THREE.PlaneGeometry(2.8, 2.8),
            new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false })
        );
        shadow.rotation.x = -Math.PI / 2;
        shadow.position.y = -2.35;
        scene.add(shadow);

        // ---- sizing + pointer
        const resize = () => {
            const w = el.clientWidth || 300, h = el.clientHeight || 330;
            renderer.setSize(w, h, false);
            camera.aspect = w / h;
            camera.updateProjectionMatrix();
        };
        const ro = new ResizeObserver(resize);
        ro.observe(el);
        resize();

        const s = { roll: 0, lx: 0, ly: 0, wide: 0, mouth: 0, blink: 1, blinkT: -1, nextBlink: performance.now() / 1000 + 3, px: 0, py: 0, tx: 0, ty: 0, scale: 1 };
        const onMove = (e) => {
            const r = el.getBoundingClientRect();
            s.tx = clamp((e.clientX - (r.left + r.width / 2)) / (window.innerWidth / 2), -1, 1);
            s.ty = clamp((e.clientY - (r.top + r.height / 2)) / (window.innerHeight / 2), -1, 1);
        };
        window.addEventListener("pointermove", onMove);

        // ---- animation loop
        let raf, last = performance.now() / 1000;
        const tick = () => {
            raf = requestAnimationFrame(tick);
            const t = performance.now() / 1000;
            const dt = Math.min(t - last, 0.05);
            last = t;
            const kk = Math.min(1, dt * 6);
            const m = modeRef.current;

            let roll = 0, lx = Math.sin(t * 0.6) * 0.5, ly = Math.sin(t * 0.45) * 0.3;
            let wide = 0, lean = 0, bobAmp = 0.08, bobSpd = 1.6, mouthT = 0;
            let outR = 0.18 + Math.sin(t * 1.6) * 0.04, outL = 0.18 + Math.sin(t * 1.6 + 1) * 0.04;
            if (m === "listening") { roll = 0.16; wide = 1; lx = 0; ly = 0; bobSpd = 2.4; outR = outL = 0.45; }
            else if (m === "thinking") { roll = -0.14; lx = -0.8; ly = -0.9; bobSpd = 1.2; outR = outL = 0.15; }
            else if (m === "looking") { wide = 1.2; lx = 0; ly = 0; lean = 1; outR = outL = 0.3; }
            else if (m === "speaking") {
                bobAmp = 0.13; bobSpd = 3.2;
                mouthT = Math.abs(Math.sin(t * 13)) * 0.6 + Math.abs(Math.sin(t * 7.3)) * 0.4;
                outR = 0.5 + Math.sin(t * 5) * 0.35;
                outL = 0.25 + Math.sin(t * 4 + 1) * 0.2;
            }
            if (REDUCE) bobAmp *= 0.25;

            if (t > s.nextBlink && s.blinkT < 0) { s.blinkT = t; s.nextBlink = t + 2.5 + Math.random() * 3; }
            if (s.blinkT >= 0) {
                const p = (t - s.blinkT) / 0.16;
                if (p >= 1) { s.blinkT = -1; s.blink = 1; } else s.blink = 1 - Math.sin(p * Math.PI) * 0.92;
            }

            const follow = m === "looking" ? 0.2 : 1;
            s.px = lerp(s.px, s.tx * follow, kk * 0.6);
            s.py = lerp(s.py, s.ty * follow, kk * 0.6);
            s.roll = lerp(s.roll, roll, kk);
            s.lx = lerp(s.lx, lx, kk);
            s.ly = lerp(s.ly, ly, kk);
            s.wide = lerp(s.wide, wide, kk);
            s.mouth = lerp(s.mouth, mouthT, 0.5);
            s.scale = lerp(s.scale, 1 + lean * 0.06, kk);

            const bob = Math.sin(t * bobSpd) * bobAmp;
            robot.position.y = bob;
            robot.rotation.y = s.px * 0.1;
            robot.scale.setScalar(s.scale);
            head.rotation.set(-s.py * 0.2 + lean * 0.08 + (m === "speaking" ? Math.sin(t * 6) * 0.03 : 0), s.px * 0.35, s.roll);
            arms[0].rotation.z = -outL;
            arms[1].rotation.z = outR;

            const pulse = 1 + Math.sin(t * (m === "listening" ? 9 : 3)) * 0.12;
            tip.scale.setScalar(pulse);
            gold.emissiveIntensity = m === "listening" ? 0.9 + Math.sin(t * 9) * 0.3 : 0.55;
            ring.scale.setScalar(1 + Math.sin(t * 2) * 0.03);
            shadow.scale.setScalar(1 - bob * 1.1);

            drawFace(fctx, 512, 320, { listen: m === "listening", dots: m === "thinking", wide: s.wide, blink: s.blink, lx: s.lx, ly: s.ly, mouth: s.mouth, t });
            tex.needsUpdate = true;
            renderer.render(scene, camera);
        };
        tick();

        return () => {
            cancelAnimationFrame(raf);
            window.removeEventListener("pointermove", onMove);
            ro.disconnect();
            scene.traverse((o) => {
                o.geometry?.dispose();
                const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
                mats.forEach((x) => { x.map?.dispose(); x.dispose(); });
            });
            pmrem.dispose();
            renderer.dispose();
            renderer.domElement.remove();
        };
    }, []);

    if (failed) return <div className={`orb ${modeRef.current}`} role="img" aria-label={`Memora is ${mode}`} />;
    return <div ref={wrap} className="robot" role="img" aria-label={`Memora the robot is ${mode}`} />;
}
