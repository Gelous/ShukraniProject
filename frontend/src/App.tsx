import { useState, useRef, useEffect } from 'react';
import './App.css';

function App() {
  const [isConnected, setIsConnected] = useState(false);
  const [isStarted, setIsStarted] = useState(false);
  const [generatedCode, setGeneratedCode] = useState<string>('<!-- Say "Nano" or type! -->');
  const [isThinking, setIsThinking] = useState(false);
  const [isAwake, setIsAwake] = useState(false);
  const [textInput, setTextInput] = useState('');
  const [rawTranscript, setRawTranscript] = useState(''); 
  const [streamingText, setStreamingText] = useState('');
  const [isVoiceEnabled, setIsVoiceEnabled] = useState(true);
  
  const videoRef = useRef<HTMLVideoElement>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const recognitionRef = useRef<any>(null);
  const silenceTimerRef = useRef<any>(null);

  const stateRef = useRef({
    isStarted: false,
    isAwake: false,
    isThinking: false,
    generatedCode: '<!-- Say "Nano" or type! -->'
  });

  useEffect(() => {
    stateRef.current = { isStarted, isAwake, isThinking, generatedCode };
  }, [isStarted, isAwake, isThinking, generatedCode]);

  const speak = (text: string) => {
    if (!isVoiceEnabled || !stateRef.current.isStarted) return;
    window.speechSynthesis.cancel();
    const cleanText = text.replace(/```[\s\S]*?```/g, '').trim();
    if (!cleanText) return;
    const utterance = new SpeechSynthesisUtterance(cleanText);
    const voices = window.speechSynthesis.getVoices();
    utterance.voice = voices.find(v => v.lang.includes('en-US')) || voices[0];
    window.speechSynthesis.speak(utterance);
  };

  const startAssistant = () => {
    setIsStarted(true);
    const unlock = new SpeechSynthesisUtterance("");
    window.speechSynthesis.speak(unlock);
    setTimeout(() => speak("Nano is ready."), 100);
    if (recognitionRef.current) try { recognitionRef.current.start(); } catch(e) {}
  };

  const restartProject = () => {
    if (window.confirm("Start a new project? Current work will be lost if not saved.")) {
        setGeneratedCode('<!-- Say "Nano" or type! -->');
        speak("Project restarted.");
    }
  };

  const saveProject = () => {
    const blob = new Blob([generatedCode], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nano-project-${new Date().getTime()}.html`;
    a.click();
    speak("Project saved to your computer.");
  };

  const endSession = () => {
    if (window.confirm("End session and close assistant?")) {
        setIsStarted(false);
        setIsAwake(false);
        window.speechSynthesis.cancel();
        if (recognitionRef.current) recognitionRef.current.stop();
        window.location.reload(); // Hard reset
    }
  };

  useEffect(() => {
    const connect = () => {
      const ws = new WebSocket(`${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.hostname}:8080`);
      wsRef.current = ws;
      ws.onopen = () => setIsConnected(true);
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data);
        if (msg.type === 'gemini_chunk') setStreamingText(prev => prev + msg.text);
        if (msg.type === 'gemini_done') {
          setIsThinking(false);
          const match = msg.fullText.match(/```(?:html|tsx|jsx|css)?\n([\s\S]*?)```/);
          if (match) setGeneratedCode(match[1]);
          setStreamingText('');
          speak(msg.fullText);
        }
      };
      ws.onclose = () => { setIsConnected(false); setTimeout(connect, 2000); };
    };
    connect();

    navigator.mediaDevices.getUserMedia({ video: true, audio: true })
      .then(stream => { if (videoRef.current) videoRef.current.srcObject = stream; })
      .catch(() => console.log("Media blocked"));

    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (SpeechRecognition) {
      const rec = new SpeechRecognition();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = 'en-US';

      rec.onresult = (event: any) => {
        if (window.speechSynthesis.speaking) window.speechSynthesis.cancel();
        let transcript = '';
        for (let i = event.resultIndex; i < event.results.length; ++i) { transcript += event.results[i][0].transcript; }
        const lower = transcript.toLowerCase().trim();
        setRawTranscript(lower);

        const wakePatterns = ['nano', 'hey nano'];
        const isWakeWord = wakePatterns.some(p => lower.includes(p));

        if (!stateRef.current.isAwake && isWakeWord) {
            setIsAwake(true); setTextInput('I am listening...'); speak("Yes?"); return;
        }

        if (stateRef.current.isAwake) {
            if (lower.includes('stop') || lower.includes('cancel')) {
                setIsAwake(false); setTextInput(''); speak("Stopped."); return;
            }
            let cmd = lower;
            wakePatterns.forEach(p => { if (cmd.includes(p)) cmd = cmd.split(p)[1] || ''; });
            const cleanCmd = cmd.trim();
            setTextInput(cleanCmd || 'Listening...');
            if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
            if (cleanCmd.length > 2) {
                silenceTimerRef.current = setTimeout(() => handleSendCommand(cleanCmd), 800);
            }
        }
      };
      rec.onend = () => { if (stateRef.current.isStarted) try { rec.start(); } catch(e) {} };
      recognitionRef.current = rec;
    }
  }, []);

  const handleSendCommand = (text?: string) => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    if (stateRef.current.isThinking) return;
    const finalCommand = text || textInput;
    if (!finalCommand || finalCommand === 'I am listening...') return;
    setIsThinking(true); setIsAwake(false); setStreamingText('');
    window.speechSynthesis.cancel(); speak("Doing it.");

    // ALWAYS capture and send the image for sketches
    const canvas = document.createElement('canvas');
    canvas.width = 640; canvas.height = 480;
    const ctx = canvas.getContext('2d');
    if (videoRef.current) ctx?.drawImage(videoRef.current, 0, 0, 640, 480);
    const imageBase64 = canvas.toDataURL('image/jpeg', 0.5).split(',')[1];

    wsRef.current.send(JSON.stringify({ type: 'command', text: finalCommand, image: imageBase64, context: stateRef.current.generatedCode }));
    setTextInput('');
  };

  return (
    <div className={`alchemist-container ${isAwake ? 'awake' : ''}`}>
      {!isStarted && (
        <div className="overlay-start">
          <div className="start-card">
            <h1>Nano Banana</h1>
            <p>Live Siri-style Assistant.</p>
            <button className="action-btn start" onClick={startAssistant}>Activate Assistant</button>
          </div>
        </div>
      )}

      <div className="sidebar">
        <div className="header">
          <h1>Nano</h1>
          <div className="header-controls">
            <button className="voice-toggle" onClick={() => setIsVoiceEnabled(!isVoiceEnabled)}>{isVoiceEnabled ? '🔊' : '🔇'}</button>
            <div className={`status-dot ${isConnected ? 'online' : 'offline'}`}></div>
          </div>
          {isThinking && <span className="thinking-tag">Working...</span>}
          {isAwake && <span className="awake-tag">Listening</span>}
        </div>

        <div className="video-wrapper">
          <video ref={videoRef} autoPlay playsInline muted />
          {isAwake && <div className="live-transcript-bubble active">{textInput}</div>}
          <div className="mic-status-pill">{isStarted ? (isAwake ? "🔴 Active" : "🟢 Waiting") : "⚪ Off"}</div>
          <div className="debug-transcript">Heard: {rawTranscript || "..."}</div>
        </div>

        <div className="command-box">
          <textarea value={textInput} onChange={(e) => setTextInput(e.target.value)} placeholder="Type or say 'Nano'..." />
          <button onClick={() => handleSendCommand()} disabled={isThinking} className="action-btn start">Execute</button>
        </div>

        <div className="project-management">
            <div className="divider"></div>
            <h3>Project</h3>
            <div className="btn-group">
                <button className="mgmt-btn save" onClick={saveProject} title="Download HTML">💾 Save</button>
                <button className="mgmt-btn restart" onClick={restartProject} title="Fresh Start">🔄 Restart</button>
            </div>
            <button className="mgmt-btn end" onClick={endSession}>🚪 End Session</button>
        </div>
      </div>

      <div className="main-stage">
        <div className="preview-header"><h3>Visual Output</h3></div>
        <div className="preview-content">
          <iframe srcDoc={`<html><head><script src="https://cdn.tailwindcss.com"></script><style>body { background: white; min-height: 100vh; padding: 20px; font-family: sans-serif; }</style></head><body>${generatedCode}</body></html>`} title="preview" />
        </div>
        {streamingText && <div className="stream-overlay"><pre>{streamingText}</pre></div>}
        <div className="code-output"><pre><code>{generatedCode}</code></pre></div>
      </div>
    </div>
  );
}

export default App;