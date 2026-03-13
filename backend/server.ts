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
    model: "nano-banana-pro-preview",
    systemInstruction: "You are a UI Alchemist with perfect vision. You can see and analyze user sketches and facial expressions through the webcam with extreme precision.\n\n- VISION: Always analyze the provided image first. If it is a SKETCH, treat it as the absolute source of truth for layout and structure. If it contains a human face, analyze the EXPRESSION to inform the mood and tone of your creation (e.g., if the user looks excited, make the UI high-energy; if calm, make it minimal).\n- WEBPAGES: Create immersive, professional-grade 3D/UI experiences using Three.js, Tailwind, and GSAP. No placeholders.\n- IMAGES & VIDEOS: Generate high-fidelity media when requested.\n- PERSISTENCE: Evolve existing code. Do not reset.\n- BREVITY: Max 10 words. Respond in the SAME LANGUAGE as the user's instruction. Let your vision-informed work speak for itself."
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
                
                let userText = data.text || "Generate a stunning UI.";
                
                // QUALITY BOOSTER: Enrich the prompt for better results
                if (userText.toLowerCase().includes('3d')) {
                    userText += " Create a rich, immersive 3D environment using Three.js with advanced lighting (DirectionalLight, AmbientLight, and shadows), textured materials, and smooth GSAP animations. Make it highly interactive and professional. CRITICAL: Ensure all hex colors are valid (e.g., 0xffffff or #ffffff). Avoid malformed literals.";
                } else if (userText.toLowerCase().includes('page') || userText.toLowerCase().includes('ui') || userText.toLowerCase().includes('web')) {
                    userText += " Use modern design principles, beautiful gradients, glassmorphism effects where appropriate, and a professional layout with Tailwind CSS. Ensure it looks like a high-end production site. CRITICAL: Ensure all hex colors are valid.";
                }

                let prompt = userText;
                if (data.context && data.context !== '<!-- Summon Nano Banana to start! -->' && !data.context.includes('Nano Banana is listening')) {
                    prompt = `MODIFY the following existing code based on this new instruction: "${userText}". \n\nEXISTING CODE:\n${data.context}\n\nKeep the overall style but apply the requested change precisely. Only return the updated code in triple backticks.`;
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
                        const result = await model.generateContentStream(parts);
                        
                        let fullText = "";
                        for await (const chunk of result.stream) {
                            const chunkText = chunk.text();
                            fullText += chunkText;
                            
                            const parts = chunk.candidates?.[0]?.content?.parts || [];
                            for (const part of parts) {
                                if (part.inlineData) {
                                    ws.send(JSON.stringify({ 
                                        type: 'gemini_media', 
                                        mimeType: part.inlineData.mimeType, 
                                        data: part.inlineData.data 
                                    }));
                                }
                            }
                            
                            if (chunkText) {
                                ws.send(JSON.stringify({ type: 'gemini_chunk', text: chunkText }));
                            }
                        }
                        
                        ws.send(JSON.stringify({ type: 'gemini_done', fullText }));
                    } catch (geminiError: any) {
                        console.error(`DEBUG: Gemini API Error (Attempt ${attempts}):`, geminiError);
                        
                        // IMPROVED: Exponential Backoff for Rate Limits (429)
                        if (attempts < maxAttempts && (geminiError.status === 429 || geminiError.message?.includes('429'))) {
                            const delay = Math.pow(2, attempts) * 1000; // 2s, 4s, 8s...
                            console.log(`DEBUG: Rate limited. Retrying in ${delay}ms...`);
                            ws.send(JSON.stringify({ type: 'status', message: `Nano is catching his breath... (Rate limited, retrying in ${delay/1000}s)` }));
                            await new Promise(resolve => setTimeout(resolve, delay));
                            return tryGenerate();
                        }

                        if (attempts < maxAttempts) {
                            const delay = attempts * 1000;
                            await new Promise(resolve => setTimeout(resolve, delay));
                            return tryGenerate();
                        }

                        ws.send(JSON.stringify({ type: 'error', message: `Alchemist Error: ${geminiError.message || "Network issue"}` }));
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
