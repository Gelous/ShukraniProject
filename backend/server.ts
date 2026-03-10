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
    model: "gemini-2.5-flash",
    systemInstruction: "You are Nano Banana (Gemini 2.5 Flash Image), an advanced AI specialized in image generation, editing, and UI design. When given a sketch or command, you can generate high-quality HTML/Tailwind CSS code OR describe image modifications in detail. Focus on context awareness, natural shadows, and perspective. Always return code inside triple backticks and image descriptions as clear, actionable text."
});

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

            // HANDLE MULTIMODAL COMMAND (Image + Text)
            if (data.type === 'command') {
                console.log('DEBUG: Processing Alchemist Command...');
                
                const parts: any[] = [{ text: data.text || "Generate the UI based on this sketch." }];
                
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
                            console.log('DEBUG: Retrying in 1 second...');
                            await new Promise(resolve => setTimeout(resolve, 1000));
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
