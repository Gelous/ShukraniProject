import { GoogleGenerativeAI } from '@google/generative-ai';
import dotenv from 'dotenv';
dotenv.config();

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY as string);
const model = genAI.getGenerativeModel({ model: "nano-banana-pro-preview" });

async function testImage() {
    try {
        const result = await model.generateContent("Generate an image of a blue banana.");
        const response = await result.response;
        console.log('Response:', JSON.stringify(response, null, 2));
        
        // Check for inlineData in candidates
        const candidate = response.candidates?.[0];
        const parts = candidate?.content?.parts || [];
        parts.forEach((part: any, i: number) => {
            if (part.inlineData) {
                console.log(`Part ${i} is inlineData: ${part.inlineData.mimeType}`);
            } else if (part.text) {
                console.log(`Part ${i} is text: ${part.text.substring(0, 100)}...`);
            }
        });
    } catch (error) {
        console.error('Error:', error);
    }
}

testImage();
