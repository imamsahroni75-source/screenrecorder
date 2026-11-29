import express from 'express';
import { fileURLToPath } from 'url';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type } from '@google/genai';
import dotenv from 'dotenv';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY || process.env.API_KEY || '',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    }
  }
});

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '50mb' }));

  const PORT = 3000;

  // API Routes
  app.post('/api/ai/script', async (req, res) => {
    try {
      const { topic, duration, tone, targetAudience } = req.body;
      if (!topic) {
        return res.status(400).json({ error: 'Topic is required' });
      }

      const prompt = `Create a professional video recording script and outline for the following topic:
Topic: "${topic}"
Duration: ${duration || '3-5 minutes'}
Tone: ${tone || 'Professional & Engaging'}
Target Audience: ${targetAudience || 'General / Tech Enthusiasts'}

Return a structured JSON response containing:
- title: Suggested catchy title
- overview: Brief summary of the video
- sections: Array of objects with { timeMarker, sectionTitle, talkingPoints (array of strings), visualCues }
- tips: Array of presentation tips for recording`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              overview: { type: Type.STRING },
              sections: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    timeMarker: { type: Type.STRING },
                    sectionTitle: { type: Type.STRING },
                    talkingPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
                    visualCues: { type: Type.STRING }
                  }
                }
              },
              tips: { type: Type.ARRAY, items: { type: Type.STRING } }
            }
          }
        }
      });

      const jsonStr = (response.text ?? '{}').trim();
      res.json(JSON.parse(jsonStr));
    } catch (error: any) {
      console.error('AI Script generation error:', error);
      res.status(500).json({ error: error.message || 'Failed to generate script' });
    }
  });

  app.post('/api/ai/summarize', async (req, res) => {
    try {
      const { recordingTitle, notes } = req.body;
      
      const prompt = `Analyze this screen recording session:
Title: "${recordingTitle || 'Untitled Recording'}"
User Notes / Context: "${notes || 'Screencast demonstration or tutorial'}"

Generate a rich summary, YouTube description, tags, and suggested timestamp chapters.
Return JSON with:
- summary: Detailed paragraph summary of the recording
- youtubeDescription: Ready-to-use description with tags
- chapters: Array of { timestamp: string, title: string }
- keyTakeaways: Array of strings`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              youtubeDescription: { type: Type.STRING },
              chapters: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    timestamp: { type: Type.STRING },
                    title: { type: Type.STRING }
                  }
                }
              },
              keyTakeaways: { type: Type.ARRAY, items: { type: Type.STRING } }
            }
          }
        }
      });

      const jsonStr = (response.text ?? '{}').trim();
      res.json(JSON.parse(jsonStr));
    } catch (error: any) {
      console.error('AI Summary error:', error);
      res.status(500).json({ error: error.message || 'Failed to generate summary' });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: process.env.DISABLE_HMR !== 'true' },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_, res) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CineRecord Studio server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
