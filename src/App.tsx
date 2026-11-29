/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Video,
  Mic,
  Monitor,
  Camera,
  Square,
  Play,
  Pause,
  Sparkles,
  Download,
  Trash2,
  FolderOpen,
  Volume2,
  Sun,
  Moon,
  FileText,
  RefreshCw,
  Cpu,
  Film,
  Pencil
} from 'lucide-react';
import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile, toBlobURL } from '@ffmpeg/util';
import { LiveAnnotationStage } from './components/AnnotationOverlay';

// IndexedDB Helper for saving video blobs
const DB_NAME = 'CineRecordDB';
const STORE_NAME = 'recordings';

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
  });
}

interface RecordingItem {
  id: string;
  title: string;
  date: string;
  duration: number;
  blob: Blob;
  size: string;
  format?: 'webm' | 'mp4';
  summary?: string;
  youtubeDescription?: string;
  chapters?: Array<{ timestamp: string; title: string }>;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<'recorder' | 'library' | 'script' | 'settings'>('recorder');
  const [darkMode, setDarkMode] = useState(true);

  // Recorder settings
  const [recordingMode, setRecordingMode] = useState<'screen' | 'webcam' | 'audio'>('screen');
  const [recordSystemAudio, setRecordSystemAudio] = useState(true);
  const [recordMic, setRecordMic] = useState(true);
  const [enableWebcam, setEnableWebcam] = useState(false);
  const [countdownSetting, setCountdownSetting] = useState<number>(3);
  const [videoQuality, setVideoQuality] = useState<'720p' | '1080p'>('1080p');

  // Error/Info banner state
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  // Annotation overlay state
  const [annotationsVisible, setAnnotationsVisible] = useState(true);
  const annotationsVisibleRef = useRef(true);
  const [showPreDrawStage, setShowPreDrawStage] = useState(false);
  const [isFallbackCanvasMode, setIsFallbackCanvasMode] = useState(false);

  // Recording state
  const [isCountingDown, setIsCountingDown] = useState(false);
  const [countdownTimer, setCountdownTimer] = useState(3);
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  // Active recorded video for preview/editor
  const [currentRecording, setCurrentRecording] = useState<RecordingItem | null>(null);

  // Library state
  const [library, setLibrary] = useState<RecordingItem[]>([]);
  const [loadingLibrary, setLoadingLibrary] = useState(true);

  // Transcoding state
  const [isTranscoding, setIsTranscoding] = useState(false);
  const [transcodeProgress, setTranscodeProgress] = useState(0);

  // AI Script Generator state
  const [scriptTopic, setScriptTopic] = useState('');
  const [scriptDuration, setScriptDuration] = useState('3-5 minutes');
  const [scriptTone, setScriptTone] = useState('Professional & Engaging');
  const [scriptAudience, setScriptAudience] = useState('General / Developers');
  const [generatedScript, setGeneratedScript] = useState<any | null>(null);
  const [generatingScript, setGeneratingScript] = useState(false);

  // AI Summary state for editor
  const [generatingSummary, setGeneratingSummary] = useState(false);

  // Media Streams & Recorder refs
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const webcamStreamRef = useRef<MediaStream | null>(null);
  const activeVideoStreamRef = useRef<MediaStream | null>(null);
  const compositorIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const sourceVideoElRef = useRef<HTMLVideoElement | null>(null);
  const annotationCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const liveStageVideoRef = useRef<HTMLVideoElement | null>(null);
  const liveFallbackCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const elapsedSecondsRef = useRef(0);
  const ffmpegRef = useRef<FFmpeg | null>(null);

  const webcamPreviewRef = useRef<HTMLVideoElement | null>(null);
  const timerIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const canvasWidth = videoQuality === '1080p' ? 1920 : 1280;
  const canvasHeight = videoQuality === '1080p' ? 1080 : 720;

  useEffect(() => {
    annotationsVisibleRef.current = annotationsVisible;
  }, [annotationsVisible]);

  // Memoize preview blob URL to avoid flickering on state updates
  const currentRecordingUrl = useMemo(() => {
    if (!currentRecording) return null;
    return URL.createObjectURL(currentRecording.blob);
  }, [currentRecording]);

  useEffect(() => {
    return () => {
      if (currentRecordingUrl) URL.revokeObjectURL(currentRecordingUrl);
    };
  }, [currentRecordingUrl]);

  // Attach active capture stream to live preview video element once stage is mounted
  useEffect(() => {
    if (isRecording && liveStageVideoRef.current && activeVideoStreamRef.current) {
      liveStageVideoRef.current.srcObject = activeVideoStreamRef.current;
      liveStageVideoRef.current.play().catch(() => {});
    }
  }, [isRecording, isFallbackCanvasMode]);

  // Initialize Dark Mode class on html
  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [darkMode]);

  // Load Library from IndexedDB
  useEffect(() => {
    loadLibraryFromDB();
  }, []);

  const loadLibraryFromDB = async () => {
    try {
      setLoadingLibrary(true);
      const db = await openDB();
      const transaction = db.transaction(STORE_NAME, 'readonly');
      const store = transaction.objectStore(STORE_NAME);
      const request = store.getAll();
      request.onsuccess = () => {
        const items = request.result || [];
        setLibrary(items.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()));
        setLoadingLibrary(false);
      };
      request.onerror = () => setLoadingLibrary(false);
    } catch (err) {
      console.error('Error loading library:', err);
      setLoadingLibrary(false);
    }
  };

  const saveRecordingToDB = async (item: RecordingItem) => {
    try {
      const db = await openDB();
      const transaction = db.transaction(STORE_NAME, 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
      store.put(item);
      transaction.oncomplete = () => {
        loadLibraryFromDB();
      };
    } catch (err) {
      console.error('Error saving recording:', err);
    }
  };

  const deleteRecordingFromDB = async (id: string) => {
    try {
      const db = await openDB();
      const transaction = db.transaction(STORE_NAME, 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
      store.delete(id);
      transaction.oncomplete = () => {
        loadLibraryFromDB();
        if (currentRecording?.id === id) {
          setCurrentRecording(null);
        }
      };
    } catch (err) {
      console.error('Error deleting recording:', err);
    }
  };

  // FFmpeg.wasm Transcode to MP4 function
  const transcodeToMP4 = async (rec: RecordingItem) => {
    try {
      setIsTranscoding(true);
      setTranscodeProgress(5);

      if (!ffmpegRef.current) {
        const ffmpeg = new FFmpeg();
        ffmpeg.on('progress', ({ progress }) => {
          setTranscodeProgress(Math.round(progress * 90));
        });
        const baseURL = 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/umd';
        await ffmpeg.load({
          coreURL: await toBlobURL(`${baseURL}/ffmpeg-core.js`, 'text/javascript'),
          wasmURL: await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, 'application/wasm'),
        });
        ffmpegRef.current = ffmpeg;
      }

      const ffmpeg = ffmpegRef.current;
      setTranscodeProgress(20);

      const inputName = 'input.webm';
      const outputName = 'output.mp4';

      await ffmpeg.writeFile(inputName, await fetchFile(rec.blob));
      setTranscodeProgress(40);

      await ffmpeg.exec(['-i', inputName, '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', outputName]);
      setTranscodeProgress(85);

      const data = await ffmpeg.readFile(outputName);
      const uint8 = data instanceof Uint8Array ? data : new TextEncoder().encode(data);
      const mp4Blob = new Blob([uint8.buffer as ArrayBuffer], { type: 'video/mp4' });
      const sizeMb = (mp4Blob.size / (1024 * 1024)).toFixed(1) + ' MB';

      const updatedRecord: RecordingItem = {
        ...rec,
        title: rec.title.replace(/\s\([^)]+\)?$/, '') + ' (MP4)',
        blob: mp4Blob,
        format: 'mp4',
        size: sizeMb
      };

      setCurrentRecording(updatedRecord);
      saveRecordingToDB(updatedRecord);
      setTranscodeProgress(100);
      setInfoMessage("Successfully transcoded recording to MP4 format!");
    } catch (err: any) {
      console.error('Transcoding error:', err);
      setInfoMessage("Transcoding failed: " + (err.message || 'Unknown FFmpeg error'));
    } finally {
      setIsTranscoding(false);
    }
  };

  // Start Countdown before recording
  const handleStartRecordingClick = () => {
    setInfoMessage(null);
    if (countdownSetting > 0) {
      setIsCountingDown(true);
      setCountdownTimer(countdownSetting);
      const interval = setInterval(() => {
        setCountdownTimer((prev) => {
          if (prev <= 1) {
            clearInterval(interval);
            setIsCountingDown(false);
            startActualRecording();
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    } else {
      startActualRecording();
    }
  };

  // Start Actual Recording with real-time HTML5 Canvas compositing for live annotations
  const startActualRecording = async () => {
    try {
      recordedChunksRef.current = [];
      let combinedStream: MediaStream;
      const targetW = canvasWidth;
      const targetH = canvasHeight;

      const buildCompositedStream = async (
        rawVideoStream: MediaStream | null,
        audioTracks: MediaStreamTrack[],
        fallbackMode: boolean
      ): Promise<MediaStream> => {
        const compCanvas = document.createElement('canvas');
        compCanvas.width = targetW;
        compCanvas.height = targetH;
        const compCtx = compCanvas.getContext('2d');

        let videoEl: HTMLVideoElement | null = null;
        if (rawVideoStream) {
          activeVideoStreamRef.current = rawVideoStream;
          videoEl = document.createElement('video');
          videoEl.muted = true;
          videoEl.playsInline = true;
          videoEl.autoplay = true;
          videoEl.srcObject = rawVideoStream;
          sourceVideoElRef.current = videoEl;

          await new Promise<void>((resolve) => {
            if (!videoEl) return resolve();
            if (videoEl.readyState >= 2) {
              videoEl.play().catch(() => {});
              return resolve();
            }
            const onReady = () => {
              videoEl?.play().catch(() => {});
              resolve();
            };
            videoEl.addEventListener('loadeddata', onReady, { once: true });
            setTimeout(onReady, 800);
          });
        } else {
          activeVideoStreamRef.current = null;
        }

        let angle = 0;
        const renderFallbackFrame = (ctx: CanvasRenderingContext2D, w: number, h: number) => {
          const grad = ctx.createLinearGradient(0, 0, w, h);
          grad.addColorStop(0, '#0f172a');
          grad.addColorStop(1, '#312e81');
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, w, h);

          // Subtle grid
          ctx.strokeStyle = 'rgba(255,255,255,0.06)';
          ctx.lineWidth = 1;
          for (let gx = 0; gx < w; gx += 80) {
            ctx.beginPath();
            ctx.moveTo(gx, 0);
            ctx.lineTo(gx, h);
            ctx.stroke();
          }
          for (let gy = 0; gy < h; gy += 80) {
            ctx.beginPath();
            ctx.moveTo(0, gy);
            ctx.lineTo(w, gy);
            ctx.stroke();
          }

          ctx.fillStyle = '#ffffff';
          ctx.font = `bold ${Math.round(w * 0.028)}px system-ui, sans-serif`;
          ctx.fillText('CineRecord Studio - Live Interactive Stage', Math.round(w * 0.05), Math.round(h * 0.12));

          ctx.fillStyle = '#a5b4fc';
          ctx.font = `${Math.round(w * 0.016)}px system-ui, sans-serif`;
          ctx.fillText(
            `Time: ${new Date().toLocaleTimeString()} · Elapsed: ${elapsedSecondsRef.current}s · Draw directly on this stage`,
            Math.round(w * 0.05),
            Math.round(h * 0.175)
          );

          angle += 0.03;
          ctx.save();
          ctx.translate(w / 2, h * 0.56);
          ctx.rotate(angle);
          ctx.fillStyle = 'rgba(99, 102, 241, 0.35)';
          ctx.strokeStyle = '#818cf8';
          ctx.lineWidth = 3;
          const box = Math.round(w * 0.14);
          ctx.fillRect(-box / 2, -box / 2, box, box);
          ctx.strokeRect(-box / 2, -box / 2, box, box);
          ctx.restore();
        };

        const compositeTick = () => {
          if (!compCtx) return;

          if (fallbackMode) {
            renderFallbackFrame(compCtx, targetW, targetH);
            if (liveFallbackCanvasRef.current) {
              const prevCtx = liveFallbackCanvasRef.current.getContext('2d');
              if (prevCtx) {
                prevCtx.clearRect(0, 0, targetW, targetH);
                prevCtx.drawImage(compCanvas, 0, 0, targetW, targetH);
              }
            }
          } else if (videoEl && videoEl.readyState >= 2) {
            compCtx.fillStyle = '#020617';
            compCtx.fillRect(0, 0, targetW, targetH);
            const vw = videoEl.videoWidth || targetW;
            const vh = videoEl.videoHeight || targetH;
            const scale = Math.min(targetW / vw, targetH / vh);
            const drawW = vw * scale;
            const drawH = vh * scale;
            const dx = (targetW - drawW) / 2;
            const dy = (targetH - drawH) / 2;
            compCtx.drawImage(videoEl, dx, dy, drawW, drawH);
          }

          // Composite Webcam PiP if enabled during Screen recording
          if (
            enableWebcam &&
            recordingMode === 'screen' &&
            webcamPreviewRef.current &&
            webcamPreviewRef.current.readyState >= 2
          ) {
            const pipW = Math.round(targetW * 0.2);
            const pipH = Math.round((pipW * 9) / 16);
            const margin = Math.round(targetW * 0.02);
            const pipX = targetW - pipW - margin;
            const pipY = targetH - pipH - margin;

            compCtx.save();
            compCtx.beginPath();
            compCtx.roundRect(pipX, pipY, pipW, pipH, 14);
            compCtx.clip();
            compCtx.translate(pipX + pipW, pipY);
            compCtx.scale(-1, 1);
            compCtx.drawImage(webcamPreviewRef.current, 0, 0, pipW, pipH);
            compCtx.restore();

            compCtx.save();
            compCtx.strokeStyle = 'rgba(99, 102, 241, 0.85)';
            compCtx.lineWidth = 3;
            compCtx.beginPath();
            compCtx.roundRect(pipX, pipY, pipW, pipH, 14);
            compCtx.stroke();
            compCtx.restore();
          }

          // Composite HTML5 Canvas Drawing Overlay in real time
          if (annotationsVisibleRef.current && annotationCanvasRef.current) {
            compCtx.drawImage(annotationCanvasRef.current, 0, 0, targetW, targetH);
          }
        };

        compositeTick();
        compositorIntervalRef.current = setInterval(compositeTick, 1000 / 30);

        const compositeStream = compCanvas.captureStream(30);
        return new MediaStream([...compositeStream.getVideoTracks(), ...audioTracks]);
      };

      if (recordingMode === 'screen') {
        let nativeScreenStream: MediaStream | null = null;
        if (navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function') {
          try {
            nativeScreenStream = await navigator.mediaDevices.getDisplayMedia({
              video: {
                width: { ideal: targetW },
                height: { ideal: targetH },
                frameRate: 30
              },
              audio: recordSystemAudio
            });
          } catch (e) {
            console.warn('Native getDisplayMedia restricted/declined, using interactive canvas recording fallback:', e);
          }
        }

        if (nativeScreenStream) {
          setIsFallbackCanvasMode(false);
          screenStreamRef.current = nativeScreenStream;
          nativeScreenStream.getVideoTracks()[0].onended = () => stopRecording();
          const audioTracks: MediaStreamTrack[] = [];
          if (nativeScreenStream.getAudioTracks().length > 0 && recordSystemAudio) {
            audioTracks.push(nativeScreenStream.getAudioTracks()[0]);
          }
          if (recordMic) {
            try {
              const mic = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
              micStreamRef.current = mic;
              if (mic.getAudioTracks().length > 0) audioTracks.push(mic.getAudioTracks()[0]);
            } catch (err) {
              console.warn('Mic access error:', err);
            }
          }
          combinedStream = await buildCompositedStream(nativeScreenStream, audioTracks, false);
        } else {
          setIsFallbackCanvasMode(true);
          setInfoMessage(
            "Screen capture (getDisplayMedia) is restricted in this preview frame. Using Interactive Canvas Stage — draw annotations directly on the live preview."
          );
          const audioTracks: MediaStreamTrack[] = [];
          if (recordMic) {
            try {
              const mic = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
              micStreamRef.current = mic;
              if (mic.getAudioTracks().length > 0) audioTracks.push(mic.getAudioTracks()[0]);
            } catch (err) {
              console.warn('Mic access error:', err);
            }
          }
          combinedStream = await buildCompositedStream(null, audioTracks, true);
        }
      } else if (recordingMode === 'webcam') {
        setIsFallbackCanvasMode(false);
        if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
          throw new Error('Camera access is not supported in this browser context.');
        }
        const webcamStream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: targetW }, height: { ideal: targetH } },
          audio: recordMic
        });
        webcamStreamRef.current = webcamStream;
        const videoOnlyStream = new MediaStream(webcamStream.getVideoTracks());
        const audioTracks = webcamStream.getAudioTracks();
        combinedStream = await buildCompositedStream(videoOnlyStream, audioTracks, false);
      } else {
        setIsFallbackCanvasMode(false);
        if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
          throw new Error('Microphone access is not supported in this browser context.');
        }
        const audioStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        micStreamRef.current = audioStream;
        combinedStream = audioStream;
      }

      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
        ? 'video/webm;codecs=vp9,opus'
        : MediaRecorder.isTypeSupported('video/webm')
        ? 'video/webm'
        : 'audio/webm';

      const mediaRecorder = new MediaRecorder(combinedStream, { mimeType });
      mediaRecorderRef.current = mediaRecorder;

      mediaRecorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          recordedChunksRef.current.push(event.data);
        }
      };

      mediaRecorder.onstop = () => {
        if (compositorIntervalRef.current) {
          clearInterval(compositorIntervalRef.current);
          compositorIntervalRef.current = null;
        }
        if (sourceVideoElRef.current) {
          sourceVideoElRef.current.srcObject = null;
          sourceVideoElRef.current = null;
        }
        activeVideoStreamRef.current = null;

        const blob = new Blob(recordedChunksRef.current, {
          type: mimeType.includes('audio') ? 'audio/webm' : 'video/webm'
        });
        const sizeMb = (blob.size / (1024 * 1024)).toFixed(1) + ' MB';
        const finalDuration = elapsedSecondsRef.current || 1;
        const newRecord: RecordingItem = {
          id: 'rec_' + Date.now(),
          title: `${
            recordingMode === 'screen'
              ? 'Screencast'
              : recordingMode === 'webcam'
              ? 'Webcam Recording'
              : 'Voice Audio'
          } ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
          date: new Date().toLocaleString(),
          duration: finalDuration,
          blob,
          format: 'webm',
          size: sizeMb
        };
        saveRecordingToDB(newRecord);
        setCurrentRecording(newRecord);

        if (screenStreamRef.current) {
          screenStreamRef.current.getTracks().forEach((t) => t.stop());
          screenStreamRef.current = null;
        }
        if (micStreamRef.current) {
          micStreamRef.current.getTracks().forEach((t) => t.stop());
          micStreamRef.current = null;
        }
        if (webcamStreamRef.current) {
          webcamStreamRef.current.getTracks().forEach((t) => t.stop());
          webcamStreamRef.current = null;
        }

        setIsRecording(false);
        setIsPaused(false);
        setIsFallbackCanvasMode(false);
        setElapsedSeconds(0);
        elapsedSecondsRef.current = 0;
      };

      mediaRecorder.start(1000);
      setIsRecording(true);
      setIsPaused(false);
      setElapsedSeconds(0);
      elapsedSecondsRef.current = 0;

      timerIntervalRef.current = setInterval(() => {
        elapsedSecondsRef.current += 1;
        setElapsedSeconds(elapsedSecondsRef.current);
      }, 1000);
    } catch (err: any) {
      console.error('Failed to start recording:', err);
      if (compositorIntervalRef.current) {
        clearInterval(compositorIntervalRef.current);
        compositorIntervalRef.current = null;
      }
      setInfoMessage(err.message || 'Failed to start recording. Please check browser permissions.');
      setIsCountingDown(false);
      setIsRecording(false);
    }
  };

  const pauseRecording = () => {
    if (mediaRecorderRef.current && isRecording) {
      if (isPaused) {
        mediaRecorderRef.current.resume();
        setIsPaused(false);
      } else {
        mediaRecorderRef.current.pause();
        setIsPaused(true);
      }
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && isRecording) {
      mediaRecorderRef.current.stop();
      if (timerIntervalRef.current) {
        clearInterval(timerIntervalRef.current);
      }
    }
  };

  // Enable webcam overlay preview
  useEffect(() => {
    if (enableWebcam && recordingMode === 'screen') {
      navigator.mediaDevices?.getUserMedia({ video: true, audio: false })
        .then((stream) => {
          webcamStreamRef.current = stream;
          if (webcamPreviewRef.current) {
            webcamPreviewRef.current.srcObject = stream;
          }
        })
        .catch((err) => {
          console.warn('Webcam error:', err);
          setEnableWebcam(false);
        });
    } else {
      if (webcamStreamRef.current && recordingMode === 'screen') {
        webcamStreamRef.current.getTracks().forEach((t) => t.stop());
        webcamStreamRef.current = null;
      }
    }
  }, [enableWebcam, recordingMode]);

  // AI Script Generation handler
  const handleGenerateScript = async () => {
    if (!scriptTopic.trim()) return;
    try {
      setGeneratingScript(true);
      const res = await fetch('/api/ai/script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topic: scriptTopic,
          duration: scriptDuration,
          tone: scriptTone,
          targetAudience: scriptAudience
        })
      });
      const data = await res.json();
      if (res.ok) {
        setGeneratedScript(data);
      } else {
        alert(data.error || 'Failed to generate script');
      }
    } catch (err) {
      console.error('Script generation error:', err);
    } finally {
      setGeneratingScript(false);
    }
  };

  // AI Summary handler for recording
  const handleGenerateSummary = async (rec: RecordingItem) => {
    try {
      setGeneratingSummary(true);
      const res = await fetch('/api/ai/summarize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recordingTitle: rec.title,
          notes: scriptTopic || 'Professional software walkthrough or tutorial demonstration'
        })
      });
      const data = await res.json();
      if (res.ok) {
        const updated = { ...rec, ...data };
        setCurrentRecording(updated);
        saveRecordingToDB(updated);
      } else {
        alert(data.error || 'Failed to generate summary');
      }
    } catch (err) {
      console.error('Summary error:', err);
    } finally {
      setGeneratingSummary(false);
    }
  };

  const formatTime = (secs: number) => {
    const mins = Math.floor(secs / 60);
    const remainSecs = secs % 60;
    return `${mins.toString().padStart(2, '0')}:${remainSecs.toString().padStart(2, '0')}`;
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col font-sans transition-colors duration-200">
      
      {/* Top Navigation Bar Contract */}
      <header className="flex items-center justify-between gap-8 px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80 backdrop-blur-md sticky top-0 z-50">
        
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-indigo-600 to-violet-500 flex items-center justify-center text-white shadow-lg shadow-indigo-500/20">
            <Video className="w-5 h-5" />
          </div>
          <span className="text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0">
            CineRecord <span className="text-indigo-600 dark:text-indigo-400 font-semibold">Studio</span>
          </span>
        </div>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300">
          <button
            onClick={() => setActiveTab('recorder')}
            className={`transition-colors whitespace-nowrap shrink-0 pb-1 border-b-2 ${
              activeTab === 'recorder'
                ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400 font-semibold'
                : 'border-transparent hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Recorder
          </button>
          <button
            onClick={() => setActiveTab('library')}
            className={`transition-colors whitespace-nowrap shrink-0 pb-1 border-b-2 ${
              activeTab === 'library'
                ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400 font-semibold'
                : 'border-transparent hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Library ({library.length})
          </button>
          <button
            onClick={() => setActiveTab('script')}
            className={`transition-colors whitespace-nowrap shrink-0 pb-1 border-b-2 ${
              activeTab === 'script'
                ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400 font-semibold'
                : 'border-transparent hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            AI Script Studio
          </button>
          <button
            onClick={() => setActiveTab('settings')}
            className={`transition-colors whitespace-nowrap shrink-0 pb-1 border-b-2 ${
              activeTab === 'settings'
                ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400 font-semibold'
                : 'border-transparent hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Settings
          </button>
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          <button
            onClick={() => setDarkMode(!darkMode)}
            className="p-2.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            title="Toggle theme"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          <button
            onClick={() => {
              setActiveTab('recorder');
              if (!isRecording) handleStartRecordingClick();
            }}
            className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg shadow-sm transition-all whitespace-nowrap shrink-0 flex items-center gap-2"
          >
            <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
            {isRecording ? 'Recording Active' : 'Start Recording'}
          </button>
        </div>

      </header>

      {/* Main Content Area */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-6 md:p-8 space-y-6">
        
        {/* Info/Notice Notification Banner */}
        {infoMessage && (
          <div className="bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-900 text-indigo-700 dark:text-indigo-300 px-4 py-3 rounded-xl flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Sparkles className="w-5 h-5 shrink-0 text-indigo-500" />
              <p className="text-sm font-medium">{infoMessage}</p>
            </div>
            <button
              onClick={() => setInfoMessage(null)}
              className="text-xs font-semibold underline hover:text-indigo-800"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Transcoding Progress Modal */}
        {isTranscoding && (
          <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center animate-fade-in">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 rounded-2xl max-w-md w-full shadow-2xl text-center space-y-6">
              <div className="w-16 h-16 rounded-2xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto">
                <Cpu className="w-8 h-8 animate-pulse" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">Transcoding to MP4</h3>
                <p className="text-xs text-slate-500 mt-1">Converting WebM container using FFmpeg.wasm in browser...</p>
              </div>

              <div className="space-y-2">
                <div className="flex justify-between text-xs font-semibold text-slate-600 dark:text-slate-400">
                  <span>Progress</span>
                  <span>{transcodeProgress}%</span>
                </div>
                <div className="w-full bg-slate-100 dark:bg-slate-800 h-2.5 rounded-full overflow-hidden">
                  <div
                    className="bg-indigo-600 h-full transition-all duration-300 rounded-full"
                    style={{ width: `${transcodeProgress}%` }}
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* COUNTDOWN OVERLAY */}
        {isCountingDown && (
          <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center animate-fade-in">
            <div className="text-center">
              <p className="text-sm font-medium text-indigo-400 uppercase tracking-widest mb-4">Starting Recording in</p>
              <div className="text-9xl font-extrabold text-white tracking-tighter animate-bounce">
                {countdownTimer}
              </div>
              <p className="text-slate-400 mt-4 text-sm">Prepare your screen or camera</p>
            </div>
          </div>
        )}

        {/* ACTIVE RECORDING FLOATING WIDGET */}
        {isRecording && (
          <div className="fixed bottom-6 right-6 z-40 bg-slate-900 border border-slate-800 text-white px-6 py-4 rounded-2xl shadow-2xl flex items-center gap-6 animate-slide-up">
            <div className="flex items-center gap-3">
              <span className="w-3 h-3 rounded-full bg-red-500 animate-ping" />
              <div>
                <p className="text-xs text-slate-400 font-medium">LIVE RECORDING</p>
                <p className="text-lg font-mono font-bold tracking-tight text-white">{formatTime(elapsedSeconds)}</p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={pauseRecording}
                className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-xs font-medium rounded-lg transition-colors flex items-center gap-1.5"
              >
                {isPaused ? <Play className="w-3.5 h-3.5 text-emerald-400" /> : <Pause className="w-3.5 h-3.5 text-amber-400" />}
                {isPaused ? 'Resume' : 'Pause'}
              </button>
              <button
                onClick={stopRecording}
                className="px-4 py-2 bg-red-600 hover:bg-red-700 text-xs font-semibold rounded-lg transition-colors flex items-center gap-1.5 shadow-lg shadow-red-500/20"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                Stop & Save
              </button>
            </div>
          </div>
        )}

        {/* TAB 1: RECORDER & PREVIEW EDITOR */}
        {activeTab === 'recorder' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-start">
            
            {/* Left: Recording Configuration Panel */}
            <div className="lg:col-span-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-6">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Recording Studio
              </h2>

              <div className="space-y-6">
                
                {/* Recording Mode Selector */}
                <div>
                  <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider block mb-3">
                    Recording Mode
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      onClick={() => setRecordingMode('screen')}
                      className={`py-2 px-3 text-xs font-medium rounded-xl border transition-all flex flex-col items-center gap-1 ${
                        recordingMode === 'screen'
                          ? 'bg-indigo-50 dark:bg-indigo-950/50 border-indigo-500 text-indigo-600 dark:text-indigo-400'
                          : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Monitor className="w-4 h-4" />
                      Screen
                    </button>
                    <button
                      onClick={() => setRecordingMode('webcam')}
                      className={`py-2 px-3 text-xs font-medium rounded-xl border transition-all flex flex-col items-center gap-1 ${
                        recordingMode === 'webcam'
                          ? 'bg-indigo-50 dark:bg-indigo-950/50 border-indigo-500 text-indigo-600 dark:text-indigo-400'
                          : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Camera className="w-4 h-4" />
                      Webcam
                    </button>
                    <button
                      onClick={() => setRecordingMode('audio')}
                      className={`py-2 px-3 text-xs font-medium rounded-xl border transition-all flex flex-col items-center gap-1 ${
                        recordingMode === 'audio'
                          ? 'bg-indigo-50 dark:bg-indigo-950/50 border-indigo-500 text-indigo-600 dark:text-indigo-400'
                          : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Mic className="w-4 h-4" />
                      Audio Only
                    </button>
                  </div>
                </div>

                {/* Audio Sources */}
                {recordingMode !== 'audio' && (
                  <div>
                    <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider block mb-3">
                      Audio Sources
                    </label>
                    <div className="space-y-3">
                      <label className="flex items-center justify-between p-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer transition-colors">
                        <div className="flex items-center gap-3">
                          <div className="p-2 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400">
                            <Mic className="w-4 h-4" />
                          </div>
                          <div>
                            <p className="text-sm font-medium text-slate-900 dark:text-white">Microphone</p>
                            <p className="text-xs text-slate-500">Record voice narration</p>
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={recordMic}
                          onChange={(e) => setRecordMic(e.target.checked)}
                          className="w-4 h-4 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500"
                        />
                      </label>

                      {recordingMode === 'screen' && (
                        <label className="flex items-center justify-between p-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer transition-colors">
                          <div className="flex items-center gap-3">
                            <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400">
                              <Volume2 className="w-4 h-4" />
                            </div>
                            <div>
                              <p className="text-sm font-medium text-slate-900 dark:text-white">System Audio</p>
                              <p className="text-xs text-slate-500">Capture browser & tab sound</p>
                            </div>
                          </div>
                          <input
                            type="checkbox"
                            checked={recordSystemAudio}
                            onChange={(e) => setRecordSystemAudio(e.target.checked)}
                            className="w-4 h-4 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500"
                          />
                        </label>
                      )}
                    </div>
                  </div>
                )}

                {/* Webcam PiP Overlay toggle if Screen mode */}
                {recordingMode === 'screen' && (
                  <div>
                    <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider block mb-3">
                      Webcam PiP Overlay
                    </label>
                    <label className="flex items-center justify-between p-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer transition-colors">
                      <div className="flex items-center gap-3">
                        <div className="p-2 rounded-lg bg-purple-50 dark:bg-purple-950/50 text-purple-600 dark:text-purple-400">
                          <Camera className="w-4 h-4" />
                        </div>
                        <div>
                          <p className="text-sm font-medium text-slate-900 dark:text-white">Floating Camera</p>
                          <p className="text-xs text-slate-500">Show webcam feed in corner</p>
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={enableWebcam}
                        onChange={(e) => setEnableWebcam(e.target.checked)}
                        className="w-4 h-4 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500"
                      />
                    </label>
                  </div>
                )}

                {/* Quality & Countdown */}
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider block mb-2">
                      Quality
                    </label>
                    <select
                      value={videoQuality}
                      onChange={(e) => setVideoQuality(e.target.value as any)}
                      className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    >
                      <option value="1080p">1080p Full HD</option>
                      <option value="720p">720p HD</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider block mb-2">
                      Countdown
                    </label>
                    <select
                      value={countdownSetting}
                      onChange={(e) => setCountdownSetting(Number(e.target.value))}
                      className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    >
                      <option value={0}>No countdown</option>
                      <option value={3}>3 Seconds</option>
                      <option value={5}>5 Seconds</option>
                    </select>
                  </div>
                </div>

                {/* Pre-record Annotation Sketchpad Toggle */}
                {recordingMode !== 'audio' && (
                  <button
                    type="button"
                    onClick={() => setShowPreDrawStage((prev) => !prev)}
                    disabled={isRecording}
                    className={`w-full py-2.5 px-4 border text-xs font-semibold rounded-xl transition-colors flex items-center justify-center gap-2 ${
                      showPreDrawStage
                        ? 'bg-indigo-50 dark:bg-indigo-950/50 border-indigo-500 text-indigo-600 dark:text-indigo-400'
                        : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Pencil className="w-4 h-4" />
                    {showPreDrawStage ? 'Hide Drawing Canvas' : 'Open Annotation Sketchpad'}
                  </button>
                )}

                {/* Big Action Button */}
                <button
                  onClick={handleStartRecordingClick}
                  disabled={isRecording}
                  className="w-full py-3.5 px-4 bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-700 hover:to-violet-700 disabled:opacity-50 text-white font-semibold rounded-xl shadow-lg shadow-indigo-500/25 transition-all flex items-center justify-center gap-2"
                >
                  <Video className="w-5 h-5" />
                  {isRecording ? 'Recording in Progress...' : `Start ${recordingMode === 'screen' ? 'Screen' : recordingMode === 'webcam' ? 'Webcam' : 'Audio'} Recording`}
                </button>

              </div>
            </div>

            {/* Right / Main: Live Annotation Stage OR Preview / Editor Workspace */}
            <div className="lg:col-span-2 space-y-6">

              {/* LIVE CAPTURE & REAL-TIME ANNOTATION STAGE */}
              {((isRecording && recordingMode !== 'audio') || (showPreDrawStage && recordingMode !== 'audio')) ? (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                        {isRecording ? 'Live Capture & Annotation Stage' : 'Annotation Sketchpad'}
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {isRecording
                          ? 'Draw with Pen, Highlighter, Arrows, Boxes, Text, or Laser — annotations are burned live into your recording.'
                          : 'Pre-draw annotations before starting. Keep them visible or clear anytime during capture.'}
                      </p>
                    </div>

                    {isRecording ? (
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-mono font-semibold text-red-600 dark:text-red-400 tabular-nums">
                          REC {formatTime(elapsedSeconds)}
                        </span>
                        <button
                          onClick={pauseRecording}
                          className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium rounded-lg transition-colors flex items-center gap-1.5"
                        >
                          {isPaused ? <Play className="w-3.5 h-3.5 text-emerald-500" /> : <Pause className="w-3.5 h-3.5 text-amber-500" />}
                          {isPaused ? 'Resume' : 'Pause'}
                        </button>
                        <button
                          onClick={stopRecording}
                          className="px-3.5 py-1.5 bg-red-600 hover:bg-red-700 text-white text-xs font-semibold rounded-lg transition-colors flex items-center gap-1.5"
                        >
                          <Square className="w-3.5 h-3.5 fill-current" />
                          Stop
                        </button>
                      </div>
                    ) : (
                      <button
                        onClick={() => setShowPreDrawStage(false)}
                        className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
                      >
                        Close Sketchpad
                      </button>
                    )}
                  </div>

                  <LiveAnnotationStage
                    width={canvasWidth}
                    height={canvasHeight}
                    canvasRef={annotationCanvasRef}
                    visible={annotationsVisible}
                    onToggleVisible={() => setAnnotationsVisible((v) => !v)}
                  >
                    {isRecording ? (
                      isFallbackCanvasMode ? (
                        <canvas
                          ref={liveFallbackCanvasRef}
                          width={canvasWidth}
                          height={canvasHeight}
                          className="w-full h-full object-contain pointer-events-none"
                        />
                      ) : (
                        <video
                          ref={liveStageVideoRef}
                          autoPlay
                          playsInline
                          muted
                          className="w-full h-full object-contain pointer-events-none"
                        />
                      )
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center bg-slate-900 text-slate-400 p-6 text-center pointer-events-none">
                        <Pencil className="w-8 h-8 mb-2 text-indigo-400" />
                        <p className="text-sm font-medium text-slate-200">Pre-Recording Drawing Canvas</p>
                        <p className="text-xs text-slate-400 mt-1 max-w-sm">
                          Sketch arrows, highlights, or notes here. When you start recording, this overlay layers live over your video feed.
                        </p>
                      </div>
                    )}
                  </LiveAnnotationStage>
                </div>
              ) : currentRecording ? (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-6">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="flex items-center gap-2">
                        <h2 className="text-lg font-bold text-slate-900 dark:text-white">{currentRecording.title}</h2>
                        <span className="text-xs font-mono font-semibold uppercase text-indigo-600 dark:text-indigo-400">
                          {currentRecording.format || 'webm'}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-xs text-slate-500 mt-1 tabular-nums">
                        <span>{currentRecording.date}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatTime(currentRecording.duration)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{currentRecording.size}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {currentRecording.format !== 'mp4' && (
                        <button
                          onClick={() => transcodeToMP4(currentRecording)}
                          disabled={isTranscoding}
                          className="px-3 py-2 bg-purple-600 hover:bg-purple-700 text-white text-xs font-semibold rounded-xl transition-colors flex items-center gap-1.5 shadow-sm whitespace-nowrap shrink-0"
                          title="Transcode WebM to MP4 using FFmpeg.wasm"
                        >
                          <Film className="w-4 h-4" />
                          Transcode to MP4
                        </button>
                      )}
                      {currentRecordingUrl && (
                        <a
                          href={currentRecordingUrl}
                          download={`${currentRecording.title}.${currentRecording.format || 'webm'}`}
                          className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-xl transition-colors flex items-center gap-2 shadow-sm whitespace-nowrap shrink-0"
                        >
                          <Download className="w-4 h-4" />
                          Download
                        </a>
                      )}
                      <button
                        onClick={() => deleteRecordingFromDB(currentRecording.id)}
                        className="p-2 text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/50 rounded-xl transition-colors"
                        title="Delete recording"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Video Player Preview */}
                  <div className="relative aspect-video bg-slate-950 rounded-xl overflow-hidden shadow-inner flex items-center justify-center">
                    {currentRecordingUrl && (
                      <video
                        key={currentRecording.id + '_' + currentRecording.blob.size}
                        src={currentRecordingUrl}
                        controls
                        className="w-full h-full object-contain"
                      />
                    )}
                  </div>

                  {/* AI Summary & Chapters Section */}
                  <div className="border-t border-slate-200 dark:border-slate-800 pt-6">
                    <div className="flex items-center justify-between mb-4">
                      <div className="flex items-center gap-2">
                        <Sparkles className="w-5 h-5 text-indigo-500" />
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">AI Video Summary & Chapters</h3>
                      </div>
                      <button
                        onClick={() => handleGenerateSummary(currentRecording)}
                        disabled={generatingSummary}
                        className="px-3.5 py-1.5 bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 text-indigo-600 dark:text-indigo-400 text-xs font-semibold rounded-lg transition-colors flex items-center gap-1.5"
                      >
                        {generatingSummary ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                        {generatingSummary ? 'Analyzing Video...' : 'Generate AI Summary'}
                      </button>
                    </div>

                    {currentRecording.summary ? (
                      <div className="space-y-4 text-sm text-slate-600 dark:text-slate-300">
                        <p className="bg-slate-50 dark:bg-slate-800/50 p-4 rounded-xl leading-relaxed">
                          {currentRecording.summary}
                        </p>

                        {currentRecording.chapters && currentRecording.chapters.length > 0 && (
                          <div>
                            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2">Suggested Chapters</p>
                            <div className="space-y-2">
                              {currentRecording.chapters.map((ch, idx) => (
                                <div key={idx} className="flex items-center justify-between p-2.5 bg-slate-50 dark:bg-slate-800/50 rounded-lg text-xs font-mono">
                                  <span className="text-indigo-600 dark:text-indigo-400 font-bold">{ch.timestamp}</span>
                                  <span className="text-slate-700 dark:text-slate-200 flex-1 ml-4 font-sans">{ch.title}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="text-center py-8 bg-slate-50 dark:bg-slate-900/50 rounded-xl border border-dashed border-slate-200 dark:border-slate-800">
                        <FileText className="w-8 h-8 text-slate-400 mx-auto mb-2" />
                        <p className="text-sm font-medium text-slate-700 dark:text-slate-300">No AI analysis yet</p>
                        <p className="text-xs text-slate-500 mt-1">Click "Generate AI Summary" above to automatically create timestamps, description, and key takeaways.</p>
                      </div>
                    )}
                  </div>

                </div>
              ) : (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-12 text-center shadow-sm">
                  <div className="w-16 h-16 rounded-2xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto mb-4">
                    <Monitor className="w-8 h-8" />
                  </div>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-2">Ready to Record Your Screen or Camera</h3>
                  <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto mb-6">
                    Select your recording mode on the left (Screen, Webcam, or Audio), then click start. While recording, draw live annotations directly onto the capture stage.
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-3">
                    <button
                      onClick={handleStartRecordingClick}
                      className="px-6 py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold rounded-xl shadow-md transition-all inline-flex items-center gap-2"
                    >
                      <Video className="w-4 h-4" />
                      Start Recording Now
                    </button>
                    {recordingMode !== 'audio' && (
                      <button
                        onClick={() => setShowPreDrawStage(true)}
                        className="px-5 py-3 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 font-semibold rounded-xl transition-all inline-flex items-center gap-2"
                      >
                        <Pencil className="w-4 h-4" />
                        Open Drawing Overlay
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Webcam Overlay Picture-in-Picture Preview Box if enabled */}
              {enableWebcam && recordingMode === 'screen' && (
                <div className="fixed top-24 right-6 z-30 w-48 aspect-video bg-slate-900 border-2 border-indigo-500/50 rounded-xl overflow-hidden shadow-2xl">
                  <video
                    ref={webcamPreviewRef}
                    autoPlay
                    playsInline
                    muted
                    className="w-full h-full object-cover -scale-x-100"
                  />
                  <div className="absolute bottom-1 left-1 bg-black/60 text-[10px] text-white px-1.5 py-0.5 rounded">
                    Webcam PiP
                  </div>
                </div>
              )}

            </div>

          </div>
        )}

        {/* TAB 2: LIBRARY */}
        {activeTab === 'library' && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">Recording Library</h2>
                <p className="text-sm text-slate-500">Manage, review, and download your past screen recordings.</p>
              </div>
              <span className="text-xs font-semibold px-3 py-1 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 rounded-full">
                {library.length} Recordings Saved
              </span>
            </div>

            {loadingLibrary ? (
              <div className="text-center py-16 text-slate-500">Loading library...</div>
            ) : library.length === 0 ? (
              <div className="text-center py-20 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                <FolderOpen className="w-12 h-12 text-slate-400 mx-auto mb-3" />
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">No recordings yet</h3>
                <p className="text-xs text-slate-500 mt-1 mb-6">Complete a screen recording to see it saved securely in your browser.</p>
                <button
                  onClick={() => setActiveTab('recorder')}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-xl shadow-sm transition-colors"
                >
                  Go to Recorder
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {library.map((item) => (
                  <div
                    key={item.id}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm flex flex-col justify-between hover:shadow-md transition-shadow"
                  >
                    <div>
                      <div className="aspect-video bg-slate-950 rounded-xl overflow-hidden mb-4 relative">
                        <video
                          src={URL.createObjectURL(item.blob)}
                          className="w-full h-full object-cover"
                        />
                        <div className="absolute top-2 left-2 bg-indigo-600 text-white text-[10px] font-mono font-bold px-2 py-0.5 rounded uppercase">
                          {item.format || 'webm'}
                        </div>
                        <div className="absolute bottom-2 right-2 bg-black/70 text-white text-[10px] font-mono px-2 py-0.5 rounded-md">
                          {formatTime(item.duration)}
                        </div>
                      </div>

                      <h3 className="text-base font-bold text-slate-900 dark:text-white truncate">{item.title}</h3>
                      <div className="flex items-center gap-2 text-xs text-slate-500 mt-1">
                        <span>{item.date}</span>
                        <span aria-hidden="true">·</span>
                        <span>{item.size}</span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-4 mt-4 border-t border-slate-100 dark:border-slate-800">
                      <button
                        onClick={() => {
                          setCurrentRecording(item);
                          setActiveTab('recorder');
                        }}
                        className="px-3 py-1.5 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100 text-xs font-semibold rounded-lg transition-colors"
                      >
                        Open & Edit
                      </button>

                      <div className="flex items-center gap-1">
                        <a
                          href={URL.createObjectURL(item.blob)}
                          download={`${item.title}.${item.format || 'webm'}`}
                          className="p-2 text-slate-500 hover:text-indigo-600 rounded-lg transition-colors"
                          title="Download"
                        >
                          <Download className="w-4 h-4" />
                        </a>
                        <button
                          onClick={() => deleteRecordingFromDB(item.id)}
                          className="p-2 text-slate-500 hover:text-red-500 rounded-lg transition-colors"
                          title="Delete"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: AI SCRIPT STUDIO */}
        {activeTab === 'script' && (
          <div className="max-w-3xl mx-auto space-y-8">
            <div>
              <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">AI Script Studio</h2>
              <p className="text-sm text-slate-500">Generate professional teleprompter scripts and outlines powered by Gemini AI before you record.</p>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-4">
              <div>
                <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider block mb-2">
                  Recording Topic / Product Name
                </label>
                <input
                  type="text"
                  value={scriptTopic}
                  onChange={(e) => setScriptTopic(e.target.value)}
                  placeholder="e.g., SaaS Dashboard Analytics Walkthrough for Q3 Release"
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-3 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider block mb-2">
                    Duration
                  </label>
                  <select
                    value={scriptDuration}
                    onChange={(e) => setScriptDuration(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value="1-2 minutes">1-2 minutes</option>
                    <option value="3-5 minutes">3-5 minutes</option>
                    <option value="5-10 minutes">5-10 minutes</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider block mb-2">
                    Tone
                  </label>
                  <select
                    value={scriptTone}
                    onChange={(e) => setScriptTone(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value="Professional & Engaging">Professional & Engaging</option>
                    <option value="Casual & Friendly">Casual & Friendly</option>
                    <option value="Educational & Step-by-Step">Educational & Step-by-Step</option>
                    <option value="High Energy Marketing">High Energy Marketing</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider block mb-2">
                    Target Audience
                  </label>
                  <input
                    type="text"
                    value={scriptAudience}
                    onChange={(e) => setScriptAudience(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <button
                onClick={handleGenerateScript}
                disabled={generatingScript || !scriptTopic.trim()}
                className="w-full py-3 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-semibold rounded-xl shadow-sm transition-all flex items-center justify-center gap-2"
              >
                {generatingScript ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                {generatingScript ? 'Generating Script with Gemini AI...' : 'Generate Professional Script'}
              </button>
            </div>

            {generatedScript && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-6">
                <div>
                  <h3 className="text-xl font-bold text-slate-900 dark:text-white">{generatedScript.title}</h3>
                  <p className="text-sm text-slate-600 dark:text-slate-300 mt-2">{generatedScript.overview}</p>
                </div>

                <div className="space-y-4">
                  <h4 className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Video Outline & Talking Points</h4>
                  {generatedScript.sections?.map((sec: any, idx: number) => (
                    <div key={idx} className="p-4 bg-slate-50 dark:bg-slate-800/50 rounded-xl space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-mono font-bold text-indigo-600 dark:text-indigo-400">{sec.timeMarker}</span>
                        <h5 className="text-sm font-semibold text-slate-900 dark:text-white flex-1 ml-4">{sec.sectionTitle}</h5>
                      </div>
                      <ul className="list-disc list-inside text-xs text-slate-600 dark:text-slate-300 space-y-1 pl-2">
                        {sec.talkingPoints?.map((tp: string, i: number) => (
                          <li key={i}>{tp}</li>
                        ))}
                      </ul>
                      {sec.visualCues && (
                        <p className="text-[11px] text-slate-500 italic mt-1">Visual cue: {sec.visualCues}</p>
                      )}
                    </div>
                  ))}
                </div>

                {generatedScript.tips && (
                  <div className="border-t border-slate-200 dark:border-slate-800 pt-4">
                    <h4 className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2">Pro Presentation Tips</h4>
                    <ul className="list-disc list-inside text-xs text-slate-600 dark:text-slate-300 space-y-1">
                      {generatedScript.tips.map((tip: string, idx: number) => (
                        <li key={idx}>{tip}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* TAB 4: SETTINGS */}
        {activeTab === 'settings' && (
          <div className="max-w-2xl mx-auto space-y-6">
            <div>
              <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">Application Settings</h2>
              <p className="text-sm text-slate-500">Configure default recording defaults and appearance.</p>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-6">
              <div className="flex items-center justify-between py-3 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <p className="text-sm font-medium text-slate-900 dark:text-white">Dark Mode Appearance</p>
                  <p className="text-xs text-slate-500">Toggle light or dark theme across CineRecord Studio.</p>
                </div>
                <button
                  onClick={() => setDarkMode(!darkMode)}
                  className="px-4 py-2 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white text-xs font-semibold rounded-xl hover:bg-slate-200 transition-colors"
                >
                  {darkMode ? 'Dark Mode Active' : 'Light Mode Active'}
                </button>
              </div>

              <div className="flex items-center justify-between py-3">
                <div>
                  <p className="text-sm font-medium text-slate-900 dark:text-white">Storage Usage</p>
                  <p className="text-xs text-slate-500">Recordings are stored securely in browser IndexedDB.</p>
                </div>
                <span className="text-xs font-mono font-bold text-indigo-600 dark:text-indigo-400">
                  {library.length} items saved
                </span>
              </div>
            </div>
          </div>
        )}

      </main>

    </div>
  );
}
