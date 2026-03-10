import { useState, useRef, useEffect } from 'react';
import './App.css';

function App() {
  const [isConnected, setIsConnected] = useState(false);
  const [generatedCode, setGeneratedCode] = useState<string>('<!-- Summon the Alchemist to start! -->');
  const [isThinking, setIsThinking] = useState(false);
  const [textInput, setTextInput] = useState('');
  const [streamingText, setStreamingText] = useState('');
  
  const videoRef = useRef<HTMLVideoElement>(null);
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    const startCamera = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true });
        if (videoRef.current) videoRef.current.srcObject = stream;
      } catch (err) { console.error("Camera access denied:", err); }
    };
    startCamera();
  }, []);

  const connectToGemini = () => {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    // Use the current hostname but port 8080 for the backend server
    const host = window.location.hostname;
    const wsUrl = `${protocol}//${host}:8080`;
    
    console.log(`Connecting to Alchemist at ${wsUrl}...`);
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      setIsConnected(true);
      console.log('Alchemist connected successfully!');
      ws.send(JSON.stringify({ type: 'start' }));
      setGeneratedCode('<!-- I am listening! Show me a sketch and type a command. -->');
    };

    ws.onerror = (err) => {
      console.error('WebSocket Error:', err);
      alert('Failed to summon the Alchemist. Is the backend running on port 8080?');
    };

    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.type === 'gemini_chunk') {
        setStreamingText(prev => prev + message.text);
      }
      if (message.type === 'gemini_done') {
        setIsThinking(false);
        const codeMatch = message.fullText.match(/```(?:html|tsx|jsx|css)?\n([\s\S]*?)```/);
        if (codeMatch && codeMatch[1]) setGeneratedCode(codeMatch[1]);
        setStreamingText('');
      }
      if (message.type === 'error') alert("ERROR: " + message.message);
      if (message.type === 'status') alert(message.message);
    };

    ws.onclose = () => setIsConnected(false);
  };

  const sendCommand = () => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    
    setIsThinking(true);
    setStreamingText('');

    // Capture the current frame from the camera
    const canvas = document.createElement('canvas');
    canvas.width = 640; canvas.height = 480;
    const ctx = canvas.getContext('2d');
    if (videoRef.current) ctx?.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
    const base64Image = canvas.toDataURL('image/jpeg', 0.6).split(',')[1];

    wsRef.current.send(JSON.stringify({
      type: 'command',
      text: textInput || "Generate code based on this sketch.",
      image: base64Image
    }));
    setTextInput('');
  };

  return (
    <div className="alchemist-container">
      <div className="sidebar">
        <div className="header">
          <h1>UI Alchemist</h1>
          <div className={`status-dot ${isConnected ? 'online' : 'offline'}`}></div>
          {isThinking && <span className="thinking-tag">Alchemizing...</span>}
        </div>

        <div className="video-wrapper">
          <video ref={videoRef} autoPlay playsInline muted />
        </div>

        <div className="controls">
          <button 
            className={`action-btn ${isConnected ? 'stop' : 'start'}`}
            onClick={isConnected ? () => wsRef.current?.close() : connectToGemini}
          >
            {isConnected ? 'Stop Session' : 'Summon Alchemist'}
          </button>
        </div>

        <div className="command-box">
          <textarea 
            value={textInput}
            onChange={(e) => setTextInput(e.target.value)}
            placeholder="Describe the UI or hold up a sketch..."
            disabled={!isConnected}
          />
          <button 
            onClick={sendCommand} 
            disabled={!isConnected || isThinking}
            className="action-btn start"
          >
            Cast Spell (Generate)
          </button>
        </div>

        <div className="cloud-section">
          <button onClick={() => wsRef.current?.send(JSON.stringify({ type: 'save_design', code: generatedCode, designName: 'Alchemist UI' }))} className="action-btn" style={{ background: '#22c55e' }}>
            Save to Cloud
          </button>
        </div>
      </div>

      <div className="main-stage">
        <div className="preview-header">
           <h3>Live Alchemy Preview</h3>
        </div>
        <div className="preview-content">
          <iframe srcDoc={`<html><head><script src="https://cdn.tailwindcss.com"></script><style>body { background: white; min-height: 100vh; padding: 20px; font-family: sans-serif; }</style></head><body>${generatedCode}</body></html>`} title="preview" />
        </div>
        
        {streamingText && (
          <div className="stream-overlay">
            <pre>{streamingText}</pre>
          </div>
        )}

        <div className="code-output">
          <pre><code>{generatedCode}</code></pre>
        </div>
      </div>
    </div>
  );
}

export default App;
