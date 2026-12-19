type Turn = { role: "user" | "assistant"; content: string };
export function wav64(samples: Float32Array, rate: number) {
  const bytes = new Uint8Array(44 + samples.length * 2),
    v = new DataView(bytes.buffer);
  const str = (at: number, s: string) =>
    bytes.set(new TextEncoder().encode(s), at);
  str(0, "RIFF");
  v.setUint32(4, bytes.length - 8, true);
  str(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, bytes.length - 44, true);
  samples.forEach((s, i) =>
    v.setInt16(
      44 + i * 2,
      Math.round(Math.max(-1, Math.min(1, s)) * 32767),
      true,
    ),
  );
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}
export function createConversation(snapshot: () => string, onAction:(text:string)=>boolean) {
  let session: AbortController | undefined,
    stream: MediaStream | undefined,
    ctx: AudioContext | undefined;
  let state = "";
  const panel = document.createElement("aside");
  panel.className = "cafe-talk";
  panel.hidden = true;
  panel.setAttribute("aria-label", "咖啡厅语音对话");
  panel.innerHTML =
    '<div><span class="voice-orb" aria-hidden="true"><i></i><i></i><i></i><svg viewBox="0 0 40 40"><path d="M9 20h2m3-5v10m4-15v20m4-17v14m4-11v8m3-4h2" stroke="currentColor" fill="none" stroke-width="2" stroke-linecap="round"/></svg></span><b role="status"></b><button type="button" class="btn-quiet">结束</button></div><p></p>';
  document.body.append(panel);
  function show(label: string, detail?: string) {
    state = label;
    panel.hidden = false;
    panel.querySelector("b")!.textContent = label;
    panel.dataset.live = String(!!session);
    panel.dataset.phase=label==='正在听'?'listening':label==='正在回答'?'speaking':session?'processing':'idle';
    panel.querySelector("button")!.textContent = session ? "结束" : "关闭";
    if (detail !== undefined) panel.querySelector("p")!.textContent = detail;
  }
  function stop() {
    session?.abort();
    session = undefined;
    stream?.getTracks().forEach((t) => t.stop());
    stream = undefined;
    void ctx?.close();
    ctx = undefined;
    panel.hidden = true;
    state = "";
  }
  panel.querySelector("button")!.onclick = stop;
  window.addEventListener("pagehide", stop);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stop();
  });
  async function toggle() {
    if (session) {
      stop();
      return;
    }
    const ctl = new AbortController(),
      signal = ctl.signal;
    session = ctl;
    const history: Turn[] = [];
    show("正在打开麦克风", "停顿后自动发送 · Esc 结束");
    try {
      if (!navigator.mediaDevices?.getUserMedia)
        throw Error("请在 HTTPS 页面或支持的浏览器中打开");
      const ac = new AudioContext({ sampleRate: 16000 });
      ctx = ac;
      await ac.resume();
      signal.throwIfAborted();
      const input = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
        },
      });
      if (signal.aborted) {
        input.getTracks().forEach((t) => t.stop());
        return;
      }
      stream = input;
      const source = ac.createMediaStreamSource(input),
        analyser = ac.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      const api = ["localhost", "127.0.0.1"].includes(location.hostname)
        ? ""
        : "https://hub.citygenius.top";
      while (!signal.aborted) {
        show(
          "正在听",
          history.at(-1)?.content || "问我排班或上岗流程 · Esc 结束",
        );
        const recorder = new MediaRecorder(input),
          parts: Blob[] = [];
        const done = new Promise<Blob>((resolve, reject) => {
          recorder.ondataavailable = (e) => parts.push(e.data);
          recorder.onstop = () =>
            resolve(new Blob(parts, { type: recorder.mimeType }));
          recorder.onerror = () => reject(Error("录音中断"));
        });
        recorder.start();
        const start = performance.now();
        let heard = 0;
        while (!signal.aborted) {
          await new Promise((r) => setTimeout(r, 60));
          analyser.getFloatTimeDomainData(samples);
          const now = performance.now();
          const power=samples.reduce((s, x) => s + x * x, 0) / samples.length;
          panel.style.setProperty('--loudness',String(Math.min(1, Math.sqrt(power)*9)));
          if (power > 0.00022)
            heard = now;
          if (
            (heard && now - heard > 1050) ||
            now - start > 20000 ||
            (!heard && now - start > 9500)
          )
            break;
        }
        if (recorder.state !== "inactive") recorder.stop();
        const blob = await done;
        signal.throwIfAborted();
        if (!heard) throw Error("没有听到声音，按 Alt+V 重试");
        input.getAudioTracks().forEach((t) => (t.enabled = false));
        show("识别与回答中");
        const decoded = await ac.decodeAudioData(await blob.arrayBuffer());
        signal.throwIfAborted();
        const res = await fetch(api + "/api/cafe/voice/turn", {
          method: "POST",
          credentials: location.hostname==='cafe.citygenius.top'?'include':'same-origin',
          signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            wav: wav64(decoded.getChannelData(0), decoded.sampleRate),
            context: snapshot(),
            history: history.slice(-6),
          }),
        });
        const result = await res.json();
        if (!res.ok) throw Error(result.error || "语音服务不可用");
        signal.throwIfAborted();
        if(onAction(result.text)){stop();return}
        const buffer = await ac.decodeAudioData(
          Uint8Array.from(atob(result.audio), (s) => s.charCodeAt(0)).buffer,
        );
        signal.throwIfAborted();
        history.push(
          { role: "user", content: result.text },
          { role: "assistant", content: result.answer },
        );
        show("正在回答", result.text + " · " + result.answer);
        const player = ac.createBufferSource();
        player.buffer = buffer;
        player.connect(ac.destination);
        await new Promise<void>((resolve) => {
          player.onended = () => resolve();
          signal.addEventListener(
            "abort",
            () => {
              player.stop();
              resolve();
            },
            { once: true },
          );
          player.start();
        });
        signal.throwIfAborted();
        input.getAudioTracks().forEach((t) => (t.enabled = true));
      }
    } catch (err) {
      if (signal.aborted) return;
      const denied =
        err instanceof DOMException && err.name === "NotAllowedError";
      stop();
      show(
        denied ? "麦克风未授权" : "语音已暂停",
        denied
          ? "允许麦克风后按 Alt+V 重试"
          : err instanceof Error && /[一-龥]/.test(err.message)
            ? err.message
            : "语音暂不可用，请使用文字口令",
      );
    }
  }
  return { toggle, stop, visible: () => !!state };
}
