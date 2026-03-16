# Mock Interviewer

An AI-powered mock interviewer that conducts realistic job interviews with voice conversations. The AI interviewer **sees** you via webcam, **hears** your voice, and **speaks** back in real-time, creating an immersive interview practice experience.

Built for the **Gemini Live Agent Challenge** - A next-generation AI agent that utilizes multimodal inputs and outputs beyond simple text-in/text-out interactions.

## 🎯 Hackathon Category: Live Agents 🗣️

**Focus**: Real-time Interaction (Audio/Vision) with natural conversation that can be interrupted.

## ✨ Key Features

- **🎙️ Bidirectional Voice Conversation**: Natural voice-to-voice interview with AI interviewer
- **👁️ Computer Vision**: AI observes your facial expressions and body language via webcam
- **📝 Grounding**: Paste job descriptions and resumes so AI asks relevant, contextual questions
- **🎚️ Interview Controls**: Choose difficulty (`warmup`, `standard`, `grilling`) and targeted focus areas
- **🌍 Language + Persona Modes**: Run interviews in multiple languages with selectable interviewer personas
- **⚡ Real-time Interruption**: Speak anytime - the AI listens and responds naturally (no turn-based)
- **📈 Live Coaching Signals**: Subtle in-session pace, answer-length, and filler-word indicators
- **📊 Comprehensive Feedback**: Detailed performance report with technical assessment, communication analysis, and actionable feedback
- **🗂️ Interview History**: Saved reports in local storage with trend metrics and one-click reopen
- **🧠 Advanced Coaching Metrics**: Response latency, talk ratio, STAR completeness, hedging, silence gaps, topic coverage, and voice confidence
- **🎭 Animated Interviewer Avatar**: Persona-aware talking/listening/thinking avatar with lightweight SVG animations
- **🏋️ Super Practice Mode**: Use a live coaching interviewer mode in real-time, plus optional generated drill sessions
- **🔁 Session Resume + Replay**: Recover interrupted sessions and replay recorded interviews with transcript seek points
- **🎨 Modern UI**: Video-call style interface with voice wave animations and speaking indicators

## 🏆 Challenge Requirements Met

### Mandatory Requirements ✅
- ✅ **Uses Gemini Live API** - Real-time multimodal streaming (Audio + Video)
- ✅ **Built with Google GenAI SDK** - `@google/genai` TypeScript SDK
- ✅ **Hosted on Google Cloud** - Cloud Run with automatic scaling
- ✅ **Beyond Text-in/Text-out** - Full duplex voice + vision pipeline

### Innovation Highlights
- **Multimodal Input**: Simultaneous audio (PCM16) + video (JPEG frames) streaming
- **Multimodal Output**: Real-time AI voice responses with transcript tracking
- **Grounding**: Job description and resume context for personalized interviews
- **Interruptible**: Voice Activity Detection (VAD) allows natural conversation flow
- **Zero-Build Frontend**: Pure HTML, vanilla JavaScript, and Tailwind CDN (no frontend build step)

### Bonus Points
- ✅ **Automated Deployment** - `deploy.sh` script for optional Cloud Run deployment
- ✅ **Technical Content** - Created for Gemini Live Agent Challenge (#GeminiLiveAgentChallenge)

## 🏗️ Architecture

```mermaid
flowchart TB
    subgraph Browser["🌐 Browser Client"]
        UI["Video Call UI<br/>(Vanilla JS + Tailwind)"]
        Cam["Webcam & Microphone<br/>(getUserMedia)"]
        AudioOut["🔊 Speaker Output<br/>(AI Voice)"]
        VideoUser["👤 User Video"]
    end
    
    subgraph BunServer["⚡ Bun Server (Google Cloud Run)"]
        WSS["WebSocket Server<br/>(/ws/media)"]
        API["REST API<br/>/api/start-session<br/>/api/end-session"]
        
        subgraph MediaProcessing["Media Processing"]
            AudioIn["📥 Audio Input<br/>PCM16 Encoding"]
            VideoIn["📷 Video Frames<br/>JPEG Capture"]
            AudioOutServer["📤 Audio Output<br/>Queue Management"]
        end
    end
    
    subgraph Gemini["🤖 Gemini Live API<br/>(Google Vertex AI)"]
        LiveAPI["Live Session<br/>(Audio + Vision)"]
        ReportAPI["Report Generation<br/>(gemini-3.1-flash-lite-preview)"]
    end
    
    Cam --"WebSocket"--> WSS
    WSS --"Audio/Video"--> AudioIn
    WSS --"Audio/Video"--> VideoIn
    
    AudioIn --"Stream"--> LiveAPI
    VideoIn --"Stream"--> LiveAPI
    
    LiveAPI --"AI Voice"--> AudioOutServer
    AudioOutServer --"WebSocket"--> AudioOut
    
    API --"Grounding Context"--> LiveAPI
    API --"Transcript"--> ReportAPI
    
    UI --> VideoUser
    
    style Browser fill:#1e293b,stroke:#475569,color:#fff
    style BunServer fill:#0f172a,stroke:#fbbf24,color:#fff
    style Gemini fill:#1e3a5f,stroke:#6366f1,color:#fff
```

### Data Flow

```
┌─────────────────────────────────────────────────────────────────┐
│                         USER BROWSER                             │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────────────┐  │
│  │ Webcam Video │  │ Microphone   │  │ Speaker (AI Voice)   │  │
│  │ (getUserMedia)│  │ (PCM16)      │  │ (AudioQueue)         │  │
│  └──────┬───────┘  └──────┬───────┘  └──────────┬───────────┘  │
│         │                 │                      ▲              │
│         └────────┬────────┴──────────────────────┘              │
│                  │ WebSocket Binary/Text                        │
└──────────────────┼──────────────────────────────────────────────┘
                   │
                   ▼
┌─────────────────────────────────────────────────────────────────┐
│                    BUN SERVER (Cloud Run)                        │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │  WebSocket Handler (/ws/media)                           │  │
│  │  ├─ Receive: PCM16 Audio + JPEG Frames                   │  │
│  │  └─ Send: Base64 Audio Chunks + JSON Status              │  │
│  └──────────────────────────────────────────────────────────┘  │
│                              │                                   │
│                              ▼                                   │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │  Gemini Live API Session                                 │  │
│  │  ├─ Input: Audio + Video (Multimodal)                    │  │
│  │  ├─ System: Job Description (Grounding)                  │  │
│  │  └─ Output: AI Voice (AUDIO modality)                    │  │
│  └──────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────┘
                   │
                   ▼
┌─────────────────────────────────────────────────────────────────┐
│              GOOGLE VERTEX AI (Gemini Live API)                  │
│  ├─ Model: gemini-live-2.5-flash-native-audio                    │
│  ├─ Modalities: AUDIO output + audio transcriptions               │
│  ├─ Real-time streaming with interruption support                │
│  └─ Multimodal: Audio + Vision processing                        │
└─────────────────────────────────────────────────────────────────┘
```

## 🚀 Quick Start

### Prerequisites

- [Bun](https://bun.sh) runtime installed
- Google Cloud account with Gemini API access
- Google Cloud project with Vertex AI API enabled
- Application Default Credentials configured (`gcloud auth application-default login`)
- Vertex AI API enabled for your project:
  ```bash
  gcloud services enable aiplatform.googleapis.com --project YOUR_PROJECT_ID
  ```

### Local Development

1. **Clone and install dependencies**
   ```bash
   git clone <repository-url>
   cd interview-companion
   bun install
   ```

2. **Set up environment variables**
   ```bash
   cp .env.example .env
   # Edit .env and set GOOGLE_CLOUD_PROJECT and GOOGLE_CLOUD_LOCATION
   ```

3. **Authenticate for Vertex AI (ADC)**
   ```bash
   gcloud auth application-default login
   gcloud config set project YOUR_PROJECT_ID
   ```

4. **Run locally**
   ```bash
   bun run dev
   ```

   The app will be available at http://localhost:3000

### Optional Environment Flags

- `ENABLE_DEBUG_ROUTES=false` keeps debug-only endpoints disabled in normal usage
- `TRUST_PROXY_HEADERS=false` should only be enabled behind a trusted proxy such as Cloud Run
- `ABANDONED_SESSION_TTL_MS=600000` controls how long disconnected sessions stay alive for reconnection
- `MAX_SESSION_AGE_MS=3600000` expires long-running abandoned sessions automatically
- `GOOGLE_GENAI_API_VERSION=v1` sets Vertex API version (use `v1` for GA endpoints)
- `REPORT_MODEL=gemini-3.1-flash-lite-preview` selects the text model for post-interview reports; if quota is unavailable the app falls back to a local transcript-based report
- `REPORT_PROMPT_MAX_CHARS=16000` caps the report prompt size so long interviews do not send an unnecessarily large transcript payload
- `LIVE_CONNECT_TIMEOUT_MS=20000` controls how long the backend waits for Vertex Live API handshake before returning a detailed error
- `SESSION_TOKEN_TTL_MS=60000` controls how long the initial WebSocket ticket remains valid
- `MAX_JOB_DESCRIPTION_CHARS=15000` and `MAX_RESUME_CHARS=10000` protect against oversized prompt payloads
- `MAX_START_SESSION_BODY_BYTES=1000000` rejects excessively large start-session requests

## 📖 How to Use

1. **Enter Job Description** (Required)
    - Paste the job description you're interviewing for
    - This provides **grounding** so AI asks relevant questions
    - Optional: Add your resume for personalized questions
    - Optional: set difficulty, language, interviewer persona, and focus areas
    - Optional: import a job posting directly from URL

2. **Start Interview**
   - Grant camera and microphone permissions
   - The AI interviewer will introduce themselves via voice
   - Video-call style interface appears with your camera feed

3. **During Interview**
   - Speak naturally - the AI hears and sees you
   - **You can interrupt anytime** - just start speaking
   - Watch the voice wave animation when AI is speaking
   - Live transcript appears below

4. **End Interview**
    - Click "End Interview" button
    - AI generates comprehensive performance report
    - Copy/download report and save progress to local interview history

5. **Super Practice Mode**
    - Enable **Super Practice (Live Coach)** in setup to practice with a live voice interviewer and real-time guidance cards
    - Optionally use generated drill sessions with guided/blind/challenge scoring
    - Retry weak questions and drill from report follow-ups

## 🌐 Optional Deployment to Google Cloud Run

You do not need Docker or Cloud Run for local development. The app runs directly with Bun. Keep Docker only if you want containerized or Cloud Run deployment.

### Option 1: Automated Deployment (Bonus Points!) ⭐

```bash
# Set your GCP project
export GCP_PROJECT_ID=your-project-id
export GOOGLE_CLOUD_PROJECT=your-project-id
export GOOGLE_CLOUD_LOCATION=us-central1

# Run automated deployment script
./deploy.sh
```

This script:
- ✅ Enables required GCP APIs
- ✅ Builds and pushes Docker image
- ✅ Deploys to Cloud Run
- ✅ Optionally generates Terraform and GitHub Actions scaffolding

### Option 2: Manual Deployment

```bash
# Build and push
docker build -t gcr.io/YOUR_PROJECT_ID/mock-interviewer .
gcloud auth configure-docker
docker push gcr.io/YOUR_PROJECT_ID/mock-interviewer

# Deploy
gcloud run deploy mock-interviewer \
  --image gcr.io/YOUR_PROJECT_ID/mock-interviewer \
  --platform managed \
  --region us-central1 \
  --allow-unauthenticated \
  --set-env-vars GOOGLE_CLOUD_PROJECT=YOUR_PROJECT_ID,GOOGLE_CLOUD_LOCATION=us-central1,GOOGLE_GENAI_API_VERSION=v1,GOOGLE_GENAI_USE_VERTEXAI=true \
  --min-instances 0 \
  --max-instances 10
```

## 📁 Project Structure

```
interview-companion/
├── index.ts                  # Bun server - WebSocket + Gemini Live API
├── package.json              # Dependencies (@google/genai)
├── tsconfig.json             # TypeScript configuration
├── .env.example              # Environment template
├── Dockerfile                # Optional container image for Cloud Run
├── .dockerignore             # Keeps local/dev files out of Docker builds
├── deploy.sh                 # Optional Cloud Run deployment script
├── README.md                 # This file
└── public/
    ├── index.html            # Zero-build frontend shell
    └── app.js                # Media capture + bidirectional audio
```

`deploy.sh` can generate optional `terraform/` and `.github/workflows/` assets when you need deployment automation.

## 🔧 Technical Implementation Details

### Audio Pipeline

**Input (User → AI):**
```
Microphone → AudioContext → ScriptProcessorNode → Float32 PCM
    ↓
Int16 PCM Encoding → Base64 → WebSocket → Gemini Live API
```

**Output (AI → User):**
```
Gemini Live API → Base64 Audio → WebSocket → AudioQueue
    ↓
AudioContext BufferSource → Speaker (with smooth playback queue)
```

### Video Pipeline

```
Webcam → Canvas (2fps sampling) → JPEG (0.7 quality) → Base64
    ↓
WebSocket → Gemini Live API (Vision input)
```

### Grounding Implementation

The AI interviewer is grounded using:
1. **Job Description** (required) - Context for technical questions
2. **Resume** (optional) - Personalized questions about experience

```typescript
const systemPrompt = `
  JOB DESCRIPTION: ${jobDescription}
  CANDIDATE BACKGROUND: ${resumeText}
  
  Conduct a professional technical interview...
`;
```

## 🎨 UI/UX Highlights

- **Dark Theme**: Professional video-call aesthetic
- **Voice Wave Animation**: Visual feedback when AI is speaking
- **Speaking Indicator**: Glowing border around AI avatar
- **Live Transcript**: Real-time conversation tracking
- **Mute/Unmute**: Standard video-call controls
- **Responsive Design**: Works on desktop and mobile

## 🧪 Reproducible Testing (for Judges)

Use these exact steps to reproduce and verify the project locally.

### 1) Environment setup

```bash
bun install
cp .env.example .env
# Edit .env and set GOOGLE_CLOUD_PROJECT (and optionally GOOGLE_CLOUD_LOCATION)
gcloud auth application-default login
```

### 2) Static checks

```bash
bun run check
node --check public/app.js
```

Expected result: no type errors and no JavaScript syntax errors.

### 3) Start the app

```bash
bun run dev
```

Expected result: server starts on `http://localhost:3000`.

### 4) Backend smoke test

```bash
curl -s http://localhost:3000/health
```

Expected result: JSON response with `"status":"healthy"`.

### 5) End-to-end multimodal test

1. Open `http://localhost:3000`
2. Paste a job description (required)
3. Allow camera and microphone permissions
4. Start interview and speak naturally (including interrupting once)
5. End interview and verify generated report appears

Expected result: live two-way voice interaction, transcript updates, and post-interview report generation.

## 📊 Performance Considerations

- **Audio Latency**: ~200-500ms end-to-end (WebSocket + Gemini)
- **Video Sampling**: 2 frames/second (balance of quality/bandwidth)
- **Cloud Run Scaling**: 0-10 instances (cost-effective, scales to demand)
- **Audio Queue**: Smooth playback with buffer management

## 🔐 Security

- Vertex AI auth uses Application Default Credentials or Cloud Run service account (no API key needed)
- Cloud Run service uses minimal IAM permissions
- No persistent data storage (sessions are ephemeral)
- HTTPS/WSS enforced in production

## 📝 Environment Variables

```bash
GOOGLE_CLOUD_PROJECT=your-gcp-project-id         # Required
GOOGLE_CLOUD_LOCATION=us-central1                # Optional, defaults to us-central1
GOOGLE_GENAI_API_VERSION=v1                      # Optional, defaults to v1
GOOGLE_GENAI_USE_VERTEXAI=true                   # Optional, defaults to true in code
REPORT_MODEL=gemini-3.1-flash-lite-preview      # Optional
SESSION_TOKEN_TTL_MS=60000                      # Optional
MAX_JOB_DESCRIPTION_CHARS=15000                 # Optional
MAX_RESUME_CHARS=10000                          # Optional
MAX_START_SESSION_BODY_BYTES=1000000            # Optional
PORT=3000                                        # Optional
```

## 🏅 Judging Criteria Alignment

### Innovation & Multimodal UX (40%)
- ✅ Breaks text-box paradigm with full voice conversation
- ✅ AI "sees" via webcam, "hears" via microphone, "speaks" via speaker
- ✅ Natural conversation flow with interruption support
- ✅ Video-call interface feels like real interview platform

### Technical Implementation (30%)
- ✅ Google GenAI SDK with Live API
- ✅ Robust WebSocket architecture with error handling
- ✅ Bidirectional audio streaming with queue management
- ✅ Multimodal processing (audio + video simultaneously)
- ✅ Grounding with job description context

### Demo & Presentation (30%)
- ✅ Clear problem: Interview practice is hard to get
- ✅ Clear solution: AI interviewer available 24/7
- ✅ Architecture diagram (see above)
- ✅ Proof of GCP deployment (Cloud Run)
- ✅ Real-time demo shows actual voice conversation

## 📄 License

MIT License - Built with ❤️ for the Gemini Live Agent Challenge

---

**Created for**: Gemini Live Agent Challenge  
**Category**: Live Agents 🗣️  
**Built with**: Gemini Live API, Bun, vanilla JavaScript, Tailwind CDN
