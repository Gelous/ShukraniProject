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
  const [mediaItems, setMediaItems] = useState<{mimeType: string, data: string}[]>([]);
  const [isMicActive, setIsMicActive] = useState(false);
  const [volume, setVolume] = useState(0);
  
  const videoRef = useRef<HTMLVideoElement>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const recognitionRef = useRef<any>(null);
  const silenceTimerRef = useRef<any>(null);
  const voicesRef = useRef<SpeechSynthesisVoice[]>([]);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);

  // Persistence Refs
  const appState = useRef({
    isStarted: false,
    isAwake: false,
    isThinking: false,
    generatedCode: ''
  });

  useEffect(() => {
    appState.current = { isStarted, isAwake, isThinking, generatedCode };
  }, [isStarted, isAwake, isThinking, generatedCode]);

  // Pre-load voices
  useEffect(() => {
    const loadVoices = () => {
      voicesRef.current = window.speechSynthesis.getVoices();
    };
    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;
  }, []);

  const speak = (text: string) => {
    if (!isVoiceEnabled || !appState.current.isStarted) return;
    window.speechSynthesis.cancel();
    
    // Clean text: remove code blocks, extra whitespace
    const cleanText = text.replace(/```[\s\S]*?```/g, '').trim();
    if (!cleanText) return;

    const utterance = new SpeechSynthesisUtterance(cleanText);
    const voices = voicesRef.current.length > 0 ? voicesRef.current : window.speechSynthesis.getVoices();
    utterance.voice = voices.find(v => v.lang.includes('en-US') && (v.name.includes('Google') || v.name.includes('Natural'))) || voices[0];
    utterance.rate = 1.0;
    window.speechSynthesis.speak(utterance);
  };

  const startAssistant = () => {
    setIsStarted(true);
    speak("Nano is active.");
    
    // 1. Media & Audio Analysis
    navigator.mediaDevices.getUserMedia({ video: true, audio: true })
      .then(s => { 
        if (videoRef.current) {
            videoRef.current.srcObject = s;
            videoRef.current.play();
        }

        // Setup Volume Meter
        const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
        const source = audioContext.createMediaStreamSource(s);
        const analyser = audioContext.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        audioContextRef.current = audioContext;
        analyserRef.current = analyser;

        const checkVolume = () => {
            if (!analyserRef.current) return;
            const data = new Uint8Array(analyserRef.current.frequencyBinCount);
            analyserRef.current.getByteFrequencyData(data);
            let sum = 0;
            for(let i=0; i<data.length; i++) sum += data[i];
            const avg = sum / data.length;
            setVolume(avg); // 0 to 255
            requestAnimationFrame(checkVolume);
        };
        checkVolume();
      })
      .catch(e => console.log("Media denied", e));

    if (recognitionRef.current) {
        try { recognitionRef.current.start(); } catch(e) { console.log("Recognition start failed", e); }
    }
  };

  useEffect(() => {
    // 0. Compatibility Check
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
        alert("CRITICAL: Your browser does not support Speech Recognition. Nano's 'Always-On' features will not work. Please use Google Chrome or Microsoft Edge.");
    }
    if (!(window as any).AudioContext && !(window as any).webkitAudioContext) {
        console.warn("AudioContext not supported. Volume meter disabled.");
    }

    // 1. Backend
    const connect = () => {
      const ws = new WebSocket(`${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.hostname}:8080`);
      wsRef.current = ws;
      ws.onopen = () => setIsConnected(true);
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data);
        if (msg.type === 'gemini_chunk') setStreamingText(prev => prev + msg.text);
        if (msg.type === 'status') {
            setStreamingText(msg.message); // Show status updates in the stream overlay
        }
        if (msg.type === 'gemini_media') {
          setMediaItems(prev => [...prev, { mimeType: msg.mimeType, data: msg.data }]);
        }
        if (msg.type === 'gemini_done') {
          setIsThinking(false);
          
          // SMART PARSER: Recover code even if backticks are missing
          let code = "";
          const backtickMatch = msg.fullText.match(/```(?:html|tsx|jsx|css|javascript|typescript)?\s*([\s\S]*?)```/);
          
          if (backtickMatch) {
            code = backtickMatch[1].trim();
          } else if (msg.fullText.includes('<!DOCTYPE') || msg.fullText.includes('<html') || msg.fullText.includes('import * as THREE')) {
            // If no backticks but looks like a full document, take the whole thing
            code = msg.fullText.trim();
          }

          if (code) {
            setGeneratedCode(code);
          } else {
            console.log("No valid code found in response");
          }
          
          setStreamingText('');
          speak(msg.fullText);
        }
        if (msg.type === 'error') {
          setIsThinking(false);
          speak("An error occurred.");
          alert(msg.message);
        }
      };
      ws.onclose = () => { 
        setIsConnected(false); 
        setTimeout(connect, 2000); 
      };
    };
    connect();

    // 3. Siri-Style Speech Recognition
    if (SpeechRecognition) {
      const rec = new SpeechRecognition();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = navigator.language || 'en-US';

      rec.onresult = (event: any) => {
        let currentTranscript = '';
        for (let i = event.resultIndex; i < event.results.length; ++i) { 
          currentTranscript += event.results[i][0].transcript; 
        }
        const lower = currentTranscript.toLowerCase().trim();
        setRawTranscript(lower);

        const HOTWORDS = ['nano', 'nanno', 'hey nano', 'hello nano', 'hi nano', 'hola nano', 'bonjour nano', 'anno', 'mano'];
        const isHotwordPresent = HOTWORDS.some(hw => lower.includes(hw));
        
        // A. WAKE WORD DETECTION
        if (!appState.current.isAwake && isHotwordPresent) {
            setIsAwake(true);
            speak("Yes?"); 
            
            let commandFound = "";
            for (const hw of HOTWORDS) {
                if (lower.includes(hw)) {
                    commandFound = lower.split(hw).pop()?.trim() || "";
                    if (commandFound) break;
                }
            }

            if (commandFound.length > 2) {
                setTextInput(commandFound);
                if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
                silenceTimerRef.current = setTimeout(() => handleExecute(commandFound), 1200);
            } else {
                setTextInput('...');
            }
            return;
        }

        // B. ACTIVE COMMAND RECORDING
        if (appState.current.isAwake) {
            if (window.speechSynthesis.speaking && lower.length > 3) window.speechSynthesis.cancel();

            if (lower.includes('stop') || lower.includes('cancel') || lower.includes('arrête')) {
                setIsAwake(false); setTextInput(''); speak("Stopped."); return;
            }

            let cleanedCommand = lower;
            HOTWORDS.forEach(hw => cleanedCommand = cleanedCommand.replace(hw, ''));
            cleanedCommand = cleanedCommand.trim();

            if (cleanedCommand) {
                setTextInput(cleanedCommand);
                if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
                if (cleanedCommand.length > 2) {
                    silenceTimerRef.current = setTimeout(() => handleExecute(cleanedCommand), 1500);
                }
            }
        }
      };

      rec.onstart = () => setIsMicActive(true);
      rec.onerror = (e: any) => { console.error("Speech Error", e.error); setIsMicActive(false); };
      rec.onend = () => { 
        setIsMicActive(false);
        if (appState.current.isStarted) try { rec.start(); } catch(e) {} 
      };
      recognitionRef.current = rec;
    }
  }, []);

  const handleExecute = (text?: string) => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    if (appState.current.isThinking) return;

    const command = text || textInput;
    if (!command || command === '...') return;

    setIsThinking(true);
    setIsAwake(false);
    setStreamingText('');
    speak("Okay.");

    const canvas = document.createElement('canvas');
    canvas.width = 640; canvas.height = 480;
    const ctx = canvas.getContext('2d');
    if (videoRef.current) ctx?.drawImage(videoRef.current, 0, 0, 640, 480);
    const img = canvas.toDataURL('image/jpeg', 0.5).split(',')[1];

    wsRef.current.send(JSON.stringify({
        type: 'command',
        text: command,
        image: img,
        context: appState.current.generatedCode
    }));
    setTextInput('');
  };

  return (
    <div className={`alchemist-container ${isAwake ? 'awake' : ''}`}>
      {!isStarted && (
        <div className="overlay-start">
          <div className="start-card">
            <h1>Nano Banana</h1>
            <p>Interactive Multimodal AI</p>
            <button className="action-btn start" onClick={startAssistant}>Activate Nano</button>
          </div>
        </div>
      )}

      <div className="sidebar">
        <div className="header">
          <h1 style={{ 
            textShadow: volume > 20 ? `0 0 ${volume/5}px var(--accent)` : 'none',
            transition: 'text-shadow 0.1s ease'
          }}>Nano</h1>
          <div className="header-controls">
            <button className="voice-toggle" onClick={() => setIsVoiceEnabled(!isVoiceEnabled)}>{isVoiceEnabled ? '🔊' : '🔇'}</button>
            <div className={`status-dot ${isConnected ? 'online' : 'offline'}`}></div>
          </div>
          {isThinking && <span className="thinking-tag">Thinking...</span>}
          {isAwake && <span className="awake-tag">Listening</span>}
        </div>

        <div className="video-wrapper">
          <video ref={videoRef} autoPlay playsInline muted />
          {isAwake && <div className="live-transcript-bubble active">{textInput}</div>}
          <div className="transcript-overlay">
            <div className="transcript-header">
              Nano is hearing {isMicActive && <span className="mic-pulse"></span>}:
            </div>
            <div className="transcript-content">{rawTranscript || "..."}</div>
          </div>
        </div>

        <div className="command-box">
          <textarea value={textInput} onChange={(e) => setTextInput(e.target.value)} placeholder="Say 'Nano' or type..." />
          <button onClick={() => handleExecute()} disabled={isThinking} className="action-btn start">Execute</button>
        </div>

        <div className="project-management">
            <div className="divider"></div>
            <div className="btn-group">
                <button className="mgmt-btn save" onClick={() => {
                    const blob = new Blob([generatedCode], { type: 'text/html' });
                    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'project.html'; a.click();
                }}>💾 Save</button>
                <button className="mgmt-btn restart" onClick={() => window.location.reload()}>🔄 Reset</button>
            </div>
        </div>
      </div>

      <div className="main-stage">
        <div className="preview-header">
          <h3>Live Interface</h3>
          {mediaItems.length > 0 && <button className="clear-assets" onClick={() => setMediaItems([])}>Clear Assets</button>}
        </div>
        
        {mediaItems.length > 0 && (
          <div className="media-gallery">
            {mediaItems.map((item, index) => (
              <div key={index} className="media-item">
                {item.mimeType.startsWith('image/') ? (
                  <img src={`data:${item.mimeType};base64,${item.data}`} alt="Generated asset" />
                ) : item.mimeType.startsWith('video/') ? (
                  <video controls src={`data:${item.mimeType};base64,${item.data}`} />
                ) : (
                  <div className="unknown-media">Unknown media type: {item.mimeType}</div>
                )}
                <div className="media-label">{item.mimeType.split('/')[1].toUpperCase()}</div>
              </div>
            ))}
          </div>
        )}

        <div className="preview-content">
          <iframe 
            srcDoc={generatedCode.includes('<html') ? generatedCode : `<html><head><script src="https://cdn.tailwindcss.com"></script><style>body { background: white; min-height: 100vh; padding: 20px; font-family: sans-serif; }</style></head><body>${generatedCode}</body></html>`} 
            title="preview" 
          />
        </div>
        {streamingText && <div className="stream-overlay"><pre>{streamingText}</pre></div>}
        <div className="code-output"><pre><code>{generatedCode}</code></pre></div>
      </div>
    </div>
  );
}

export default App;
