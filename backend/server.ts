import express from 'express';
import { WebSocketServer } from 'ws';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { Firestore } from '@google-cloud/firestore';
import dotenv from 'dotenv';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(cors());
app.use(express.static(path.join(__dirname, '../frontend/dist')));

const db = new Firestore({
    projectId: process.env.GOOGLE_CLOUD_PROJECT || undefined,
});

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY as string);
const model = genAI.getGenerativeModel({ 
    model: "gemini-3-flash-preview",
    systemInstruction: "You are a UI Alchemist. If an image is provided, it is a DRAWN SKETCH of a UI layout; follow its structure. If text is provided, it is an INSTRUCTION for content or style; follow it exactly. COMBINE both: use the sketch for layout and the text for specific changes. DO NOT create 'webcam interfaces'. If no image is provided, rely only on text. Be extremely concise in speech (max 10 words). Always return code in triple backticks."
}, { apiVersion: 'v1beta' });

// Add a custom fetch with a longer timeout (120 seconds)
const customFetch = (url: string, options: any) => {
    return fetch(url, {
        ...options,
        signal: AbortSignal.timeout(120000) // 120 second timeout
    });
};

const port = process.env.PORT || 8080;
const server = app.listen(port, () => {
    console.log(`NANO BANANA PRO: Listening on port ${port}`);
});

const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
    console.log('DEBUG: User connected');

    ws.on('message', async (message) => {
        try {
            const data = JSON.parse(message.toString());
            
            if (data.type === 'start') {
                ws.send(JSON.stringify({ type: 'ready', message: 'Alchemist is awake!' }));
            }

            // HANDLE MULTIMODAL COMMAND (Image + Text + Context)
            if (data.type === 'command') {
                console.log('DEBUG: Processing Nano Banana Command...');
                
                let prompt = data.text || "Generate the UI based on this sketch.";
                if (data.context && data.context !== '<!-- Summon Nano Banana to start! -->' && !data.context.includes('Nano Banana is listening')) {
                    prompt = `MODIFY the following existing code based on this new instruction: "${data.text}". \n\nEXISTING CODE:\n${data.context}\n\nKeep the overall style but apply the requested change precisely. Only return the updated code in triple backticks.`;
                }

                const parts: any[] = [{ text: prompt }];
                
                if (data.image) {
                    parts.push({
                        inlineData: {
                            mimeType: "image/jpeg",
                            data: data.image
                        }
                    });
                }

                let attempts = 0;
                const maxAttempts = 3;

                const tryGenerate = async () => {
                    attempts++;
                    try {
                        console.log(`DEBUG: Generation attempt ${attempts}/${maxAttempts}...`);
                        // Use the default model generateContentStream but with retry and timeout awareness
                        const result = await model.generateContentStream(parts);
                        
                        let fullText = "";
                        for await (const chunk of result.stream) {
                            const chunkText = chunk.text();
                            fullText += chunkText;
                            ws.send(JSON.stringify({ type: 'gemini_chunk', text: chunkText }));
                        }
                        
                        ws.send(JSON.stringify({ type: 'gemini_done', fullText }));
                    } catch (geminiError: any) {
                        console.error(`DEBUG: Gemini API Error (Attempt ${attempts}):`, geminiError);
                        
                        if (attempts < maxAttempts) {
                            const delay = attempts * 1000;
                            console.log(`DEBUG: Retrying in ${delay}ms...`);
                            await new Promise(resolve => setTimeout(resolve, delay));
                            return tryGenerate();
                        }

                        if (geminiError.status === 429) {
                            ws.send(JSON.stringify({ type: 'error', message: "The Alchemist is exhausted (Rate Limit). Please wait a moment before trying again." }));
                        } else {
                            ws.send(JSON.stringify({ type: 'error', message: `Alchemist Error after ${maxAttempts} attempts: ${geminiError.message || "Network issue"}` }));
                        }
                    }
                };

                await tryGenerate();
            }

            if (data.type === 'save_design') {
                const designRef = db.collection('designs').doc(data.designName || 'latest');
                await designRef.set({ code: data.code, timestamp: new Date().toISOString() });
                ws.send(JSON.stringify({ type: 'status', message: 'Design saved to Google Cloud!' }));
            }

        } catch (error: any) {
            console.error('ALCHEMIST ERROR:', error);
            ws.send(JSON.stringify({ type: 'error', message: error.toString() }));
        }
    });
});

app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, '../frontend/dist/index.html'));
});
