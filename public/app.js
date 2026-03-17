// Mock Interviewer — AI Interview Practice
// Full Wizard Edition with Role Detection

let sessionId = null;
let sessionToken = null;
let mediaStream = null;
let mediaSocket = null;
let audioContext = null;
let audioOutputContext = null;
let frameInterval = null;
let isRecording = false;
let isMuted = false;
let clientTranscriptLog = [];
let audioProcessor = null;
let audioInputSource = null;
let audioCaptureSink = null;
let aiVolume = 0.95;
let inboundAudioChunkCount = 0;
let lastAudioSeq = 0;
const recentAudioSignatures = new Map();

// Audio configuration
const AUDIO_INPUT_SAMPLE_RATE = 16000;
const AUDIO_OUTPUT_SAMPLE_RATE = 24000;
const AUDIO_CHANNELS = 1;

// Audio Engine Configuration - MUST be defined before any functions use it
const AUDIO_CONFIG = {
  sampleRate: 24000,
  minStartBufferMs: 120,
  resumeBufferMs: 80,
  minScheduleLeadMs: 30,
  fadeInDuration: 0.012,
  fadeOutDuration: 0.02,
  drainTimeoutMs: 1200
};

// No longer needed - using apiState for transcript management

// Transcript management
// Using apiState for transcript batching - see API EFFICIENCY section

// Wizard state
let currentStep = 1;
let selectedRole = null;
let detectedRole = null;
let setupPreviewStream = null;
let selectedDifficulty = 'standard';
let targetDurationMinutes = 30;
let selectedFocusAreas = [];
let selectedLanguage = 'en';
let selectedPersona = 'professional';
let selectedSessionMode = 'standard';
let selectedLivePracticeStyle = 'guided';
let interviewStartedAtMs = null;
let interviewElapsedMs = 0;
let interviewTimerInterval = null;
let activeInterviewConfig = null;
let lastAIQuestionSummary = '';

let realtimeFeedbackState = {
  userTurnCount: 0,
  totalUserWords: 0,
  totalAiWords: 0,
  firstUserTurnAtMs: null,
  lastUserTurnAtMs: null,
  lastAnswerWords: 0,
  fillerCount: 0,
  hedgingCount: 0,
  responseLatencyMsPerQuestion: [],
  pendingQuestionAtMs: null,
  longPauseCount: 0,
  longPauseEvents: [],
  longPauseTimer: null,
  topicKeywords: [],
  mentionedKeywords: new Set(),
  starByAnswer: [],
  audioConfidenceSamples: [],
  currentAnswerAudioSamples: [],
  currentAnswerIndex: 0,
  isThinking: false
};

let practiceModeState = {
  active: false,
  mode: 'guided',
  questions: [],
  currentIndex: 0,
  attempts: [],
  weakQuestionSeeds: []
};

let sessionSnapshotTimer = null;
const SESSION_RESUME_STORAGE_KEY = 'active_interview_resume_v1';
const SESSION_RESUME_TTL_MS = 10 * 60 * 1000;

let replayState = {
  mediaRecorder: null,
  chunks: [],
  startAtMs: null,
  db: null,
  latestReplayId: null,
  mixContext: null,
  mixDestination: null,
  micSourceNode: null,
  aiSourceNode: null,
  micGainNode: null,
  aiGainNode: null,
  aiCaptureDestination: null
};

let avatarState = 'idle';
let avatarAnimationHandle = null;
let avatarReactionTimeout = null;
let liveCoachRequestInFlight = null;
let lastCoachedQuestion = '';
let liveCoachDebounceTimer = null;
let liveCoachTurnBuffer = '';

const DIFFICULTY_LABELS = {
  warmup: 'Warm-up',
  standard: 'Standard',
  grilling: 'Grilling'
};

const LANGUAGE_LABELS = {
  en: 'English',
  es: 'Espanol',
  fr: 'Francais',
  de: 'Deutsch',
  pt: 'Portugues',
  ja: 'Japanese',
  zh: 'Mandarin',
  hi: 'Hindi',
  ar: 'Arabic',
  ko: 'Korean',
  it: 'Italian'
};

const PERSONA_LABELS = {
  professional: 'Professional Interviewer',
  'supportive-coach': 'Supportive Coach',
  'no-nonsense': 'No-nonsense Evaluator',
  'friendly-peer': 'Friendly Peer'
};

const FOCUS_AREA_OPTIONS = [
  'technical deep-dive',
  'behavioral',
  'system design',
  'culture fit',
  'salary negotiation',
  'intro pitch'
];

const HISTORY_STORAGE_KEY = 'interview_history_v1';
const HISTORY_STORAGE_VERSION = 1;
const HISTORY_MAX_ITEMS = 50;

const FILLER_WORD_REGEX = /(?:^|[.!?;,]\s+|\s)(um+|uh+|you know|i mean|sort of|kind of|basically|actually)(?=\s|[.!?,;]|$)/gi;
const HEDGING_WORD_REGEX = /\b(i think|maybe|probably|i guess|sort of|kind of|might|possibly)\b/gi;
const STAR_PATTERNS = {
  s: /\b(situation|context|at the time|in my previous role|when I was)\b/i,
  t: /\b(task|goal|objective|responsible for|needed to)\b/i,
  a: /\b(action|i did|i implemented|i led|i built|i designed|i changed|i decided)\b/i,
  r: /\b(result|outcome|impact|improved|reduced|increased|saved|delivered|achieved)\b/i
};

// ============================================
// CLEAN CODE: HTTP Utilities with Timeout
// ============================================

/**
 * Fetch with timeout support using AbortController
 * @param {string} url - URL to fetch
 * @param {Object} options - Fetch options
 * @param {number} timeoutMs - Timeout in milliseconds (default: 30000)
 * @returns {Promise<Response>} Fetch response
 */
async function fetchWithTimeout(url, options = {}, timeoutMs = 30000) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  const externalSignal = options.signal;

  let removeExternalAbortListener = null;
  if (externalSignal && typeof externalSignal.addEventListener === 'function') {
    const onExternalAbort = () => controller.abort();
    externalSignal.addEventListener('abort', onExternalAbort);
    removeExternalAbortListener = () => externalSignal.removeEventListener('abort', onExternalAbort);
  }

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal
    });
    clearTimeout(timeoutId);
    if (removeExternalAbortListener) {
      removeExternalAbortListener();
    }
    return response;
  } catch (error) {
    clearTimeout(timeoutId);
    if (removeExternalAbortListener) {
      removeExternalAbortListener();
    }
    if (externalSignal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    if (error.name === 'AbortError') {
      throw new Error(`Request timeout after ${timeoutMs}ms`);
    }
    throw error;
  }
}

// Role Templates Database
const ROLE_TEMPLATES = {
  'frontend-dev': {
    name: 'Frontend Developer',
    icon: '💻',
    description: 'Builds user interfaces and client-side applications using modern frameworks like React, Vue, or Angular.',
    jobDescription: `Senior Frontend Developer

We're looking for a Senior Frontend Developer to join our engineering team. You'll be responsible for building intuitive user interfaces and delivering exceptional user experiences.

Requirements:
• 4+ years of experience with React, Vue, or Angular
• Strong proficiency in JavaScript/TypeScript
• Experience with modern CSS frameworks (Tailwind, Styled Components)
• Knowledge of state management (Redux, Zustand, Context API)
• Understanding of web performance optimization
• Experience with testing frameworks (Jest, Cypress, Playwright)
• Familiarity with CI/CD pipelines and Git workflows
• Strong eye for design and UX/UI best practices

Nice to have:
• Experience with Next.js or similar frameworks
• Knowledge of GraphQL
• Experience with design systems
• Background in accessibility (WCAG) standards
• Experience mentoring junior developers

What you'll do:
• Build responsive, performant web applications
• Collaborate with designers to implement pixel-perfect interfaces
• Optimize application performance and loading times
• Write clean, maintainable, and well-tested code
• Participate in code reviews and technical discussions
• Contribute to our component library and design system`,
    resume: `Frontend Developer with 5 years of experience

Technical Skills:
• React, TypeScript, Next.js
• Tailwind CSS, Styled Components
• Redux Toolkit, React Query
• Jest, React Testing Library, Cypress
• Git, GitHub Actions

Experience:
• Built and maintained multiple React applications serving 100K+ users
• Implemented design system used across 5 product teams
• Reduced bundle size by 40% through code splitting and lazy loading
• Led migration from class components to functional components with hooks
• Mentored 3 junior developers

Projects:
• E-commerce platform with real-time inventory
• Analytics dashboard with complex data visualizations
• Internal CMS for content management`  },
  
  'backend-dev': {
    name: 'Backend Developer',
    icon: '⚙️',
    description: 'Designs and implements server-side logic, databases, and APIs that power applications.',
    jobDescription: `Senior Backend Developer

Join our backend team to design and build scalable systems that power our platform serving millions of users.

Requirements:
• 4+ years of experience with Python, Node.js, Go, or Java
• Strong understanding of RESTful API design and GraphQL
• Experience with relational databases (PostgreSQL, MySQL) and NoSQL (MongoDB, Redis)
• Knowledge of microservices architecture and distributed systems
• Understanding of cloud platforms (AWS, GCP, or Azure)
• Experience with containerization (Docker, Kubernetes)
• Familiarity with message queues (Kafka, RabbitMQ, SQS)
• Strong debugging and performance optimization skills

Nice to have:
• Experience with event-driven architectures
• Knowledge of data engineering and ETL pipelines
• Experience with service mesh (Istio, Linkerd)
• Understanding of observability (monitoring, logging, tracing)

What you'll do:
• Design and implement scalable backend services
• Optimize database queries and system performance
• Build and maintain APIs for internal and external consumers
• Participate in on-call rotation and incident response
• Collaborate with frontend teams on API contracts`,
    resume: `Backend Developer with 6 years of experience

Technical Skills:
• Python, Node.js, Go
• PostgreSQL, MongoDB, Redis
• AWS (EC2, Lambda, S3, RDS)
• Docker, Kubernetes
• GraphQL, REST APIs
• Kafka, RabbitMQ

Experience:
• Designed microservices architecture serving 2M+ daily active users
• Reduced API response times by 60% through optimization
• Built real-time notification system handling 10K+ events/second
• Implemented caching strategy reducing database load by 70%
• Led migration from monolith to microservices

Projects:
• Payment processing system with 99.99% uptime
• Real-time data pipeline processing 1TB+ daily
• Authentication service supporting OAuth2 and SSO`  },
  
  'fullstack-dev': {
    name: 'Full Stack Developer',
    icon: '🚀',
    description: 'Works across the entire stack, from database to user interface, building complete features.',
    jobDescription: `Full Stack Developer

We're seeking a versatile Full Stack Developer who can own features end-to-end, from database design to pixel-perfect UI implementation.

Requirements:
• 3+ years of full stack development experience
• Proficiency in JavaScript/TypeScript (Node.js and React/Vue)
• Experience with SQL and NoSQL databases
• Understanding of cloud infrastructure and deployment
• Knowledge of frontend build tools and bundlers
• Experience with authentication and authorization (JWT, OAuth)
• Familiarity with testing at all levels (unit, integration, e2e)
• Strong problem-solving and debugging skills

Nice to have:
• Experience with TypeScript across the entire stack
• Knowledge of DevOps practices and CI/CD
• Experience with mobile development (React Native, Flutter)
• Understanding of SEO and web performance

What you'll do:
• Build complete features from database schema to UI
• Optimize application performance across the stack
• Collaborate with product and design teams
• Participate in architectural decisions
• Mentor team members on best practices`,
    resume: `Full Stack Developer with 4 years of experience

Technical Skills:
Frontend: React, TypeScript, Next.js, Tailwind CSS
Backend: Node.js, Express, Python, Django
Database: PostgreSQL, MongoDB, Redis
DevOps: Docker, AWS, GitHub Actions

Experience:
• Built SaaS platform from MVP to 50K+ users
• Implemented real-time collaboration features using WebSockets
• Designed and built RESTful APIs consumed by web and mobile apps
• Optimized database queries reducing response time by 50%
• Set up CI/CD pipeline reducing deployment time by 70%

Projects:
• Project management tool with real-time updates
• E-learning platform with video streaming
• Internal analytics dashboard`  },
  
  'mobile-dev': {
    name: 'Mobile Developer',
    icon: '📱',
    description: 'Creates native or cross-platform mobile applications for iOS and Android.',
    jobDescription: `Mobile Developer

Join our mobile team to build beautiful, performant apps that users love. We're looking for someone passionate about mobile UX and performance.

Requirements:
• 3+ years of mobile development experience
• Proficiency in Swift/Kotlin or React Native/Flutter
• Strong understanding of mobile UI/UX principles
• Experience with mobile app architecture (MVVM, Redux, BLoC)
• Knowledge of mobile performance optimization
• Understanding of app store submission processes
• Experience with RESTful APIs and GraphQL
• Familiarity with mobile testing frameworks

Nice to have:
• Published apps in App Store or Google Play
• Experience with AR/VR or ML on mobile
• Knowledge of mobile security best practices
• Understanding of offline-first architectures

What you'll do:
• Build and maintain iOS/Android applications
• Collaborate with designers on mobile-first experiences
• Optimize app performance and reduce bundle size
• Implement features using device capabilities (camera, GPS, sensors)
• Maintain high code quality through testing`,
    resume: `Mobile Developer with 4 years of experience

Technical Skills:
• Swift, iOS Development, Xcode
• React Native, TypeScript
• Firebase, Realm, Core Data
• REST APIs, GraphQL
• Fastlane, CI/CD for mobile

Experience:
• Published 3 apps on App Store with 4.8+ rating
• Reduced app launch time by 40% through optimization
• Implemented offline-first architecture
• Built custom UI components and animations
• Integrated payment systems and in-app purchases

Projects:
• Fitness tracking app with Apple Health integration
• Social media app with real-time messaging
• Food delivery app with location tracking`  },
  
  'devops': {
    name: 'DevOps Engineer',
    icon: '🔄',
    description: 'Bridges development and operations, focusing on CI/CD, infrastructure, and automation.',
    jobDescription: `DevOps Engineer

We're looking for a DevOps Engineer to help us build reliable, scalable infrastructure and streamline our development workflows.

Requirements:
• 4+ years of DevOps or SRE experience
• Strong knowledge of cloud platforms (AWS, GCP, or Azure)
• Experience with Infrastructure as Code (Terraform, CloudFormation, Pulumi)
• Proficiency with container orchestration (Kubernetes, ECS)
• Strong scripting skills (Python, Bash, Go)
• Experience with CI/CD tools (GitHub Actions, Jenkins, GitLab CI)
• Knowledge of monitoring and observability (Datadog, Prometheus, Grafana)
• Understanding of security best practices and compliance

Nice to have:
• Experience with service mesh (Istio, Consul)
• Knowledge of GitOps practices (ArgoCD, Flux)
• Experience with chaos engineering
• Certifications (AWS, CKA, etc.)

What you'll do:
• Design and maintain cloud infrastructure
• Build and optimize CI/CD pipelines
• Implement monitoring, alerting, and incident response
• Improve system reliability and performance
• Collaborate with development teams on deployment strategies`,
    resume: `DevOps Engineer with 5 years of experience

Technical Skills:
• AWS, GCP, Azure
• Kubernetes, Docker, Helm
• Terraform, Ansible
• Python, Bash, Go
• GitHub Actions, Jenkins
• Prometheus, Grafana, ELK Stack

Experience:
• Migrated 50+ services to Kubernetes
• Reduced infrastructure costs by 40% through optimization
• Built GitOps pipeline deploying 100+ times daily
• Implemented zero-downtime deployment strategy
• Set up comprehensive monitoring and alerting

Projects:
• Multi-region Kubernetes cluster setup
• Automated disaster recovery system
• Infrastructure cost optimization initiative`  },
  
  'data-scientist': {
    name: 'Data Scientist',
    icon: '📊',
    description: 'Analyzes complex data to extract insights and build predictive models using ML/AI.',
    jobDescription: `Data Scientist

Join our data team to uncover insights and build machine learning models that drive business decisions.

Requirements:
• Master's or PhD in Computer Science, Statistics, Mathematics, or related field
• 3+ years of industry experience in data science
• Strong proficiency in Python and data science libraries (pandas, scikit-learn, PyTorch/TensorFlow)
• Experience with SQL and data warehousing
• Understanding of statistical modeling and machine learning algorithms
• Experience with data visualization tools
• Knowledge of cloud data platforms (AWS SageMaker, Databricks, BigQuery)
• Strong communication skills for presenting findings

Nice to have:
• Experience with deep learning and neural networks
• Knowledge of MLOps and model deployment
• Experience with NLP or computer vision
• Publications in relevant conferences

What you'll do:
• Analyze large datasets to extract actionable insights
• Build and deploy machine learning models
• Design and evaluate A/B tests
• Create data visualizations and dashboards
• Collaborate with product and engineering teams`,
    resume: `Data Scientist with 4 years of experience

Technical Skills:
• Python, R, SQL
• pandas, NumPy, scikit-learn
• TensorFlow, PyTorch
• AWS SageMaker, Databricks
• Tableau, matplotlib, seaborn
• Spark, Hadoop

Experience:
• Built recommendation system increasing engagement by 25%
• Developed churn prediction model with 85% accuracy
• Created NLP pipeline for sentiment analysis
• Designed and analyzed 20+ A/B tests
• Built forecasting models for demand prediction

Projects:
• Customer segmentation using clustering
• Fraud detection system
• Predictive maintenance model for IoT devices`  },
  
  'product-manager': {
    name: 'Product Manager',
    icon: '📋',
    description: 'Defines product strategy, prioritizes features, and ensures teams build the right things.',
    jobDescription: `Product Manager

We're seeking a Product Manager to lead our product development efforts and deliver value to our customers.

Requirements:
• 3+ years of product management experience in tech
• Strong analytical and problem-solving skills
• Experience with agile methodologies and sprint planning
• Ability to work with data to make informed decisions
• Strong communication and stakeholder management skills
• Understanding of software development lifecycle
• Experience with product analytics tools (Mixpanel, Amplitude)
• Track record of shipping successful products

Nice to have:
• Technical background or CS degree
• Experience in our industry vertical
• MBA or similar business education
• Experience with user research methodologies

What you'll do:
• Define product strategy and roadmap
• Prioritize features based on user needs and business goals
• Write clear product requirements and user stories
• Work closely with engineering and design teams
• Analyze product metrics and user feedback
• Present to leadership and stakeholders`,
    resume: `Product Manager with 5 years of experience

Skills:
• Product strategy and roadmap development
• Agile/Scrum methodologies
• Data analysis and A/B testing
• User research and journey mapping
• Stakeholder management
• SQL, Mixpanel, Amplitude

Experience:
• Led product team building SaaS platform from 0 to $5M ARR
• Defined and launched 3 major product lines
• Improved user retention by 35% through data-driven iterations
• Managed roadmap for team of 12 engineers
• Conducted 50+ user interviews and usability tests

Achievements:
• Launched feature generating $500K additional revenue
• Reduced time-to-value for new users by 50%
• Built product team hiring and onboarding process`  },
  
  'ux-designer': {
    name: 'UX Designer',
    icon: '🎨',
    description: 'Creates user-centered designs through research, wireframes, and prototypes.',
    jobDescription: `UX Designer

We're looking for a UX Designer to create intuitive, delightful experiences for our users. You'll work on complex problems and shape how millions interact with our product.

Requirements:
• 3+ years of UX design experience
• Strong portfolio demonstrating user-centered design process
• Proficiency with design tools (Figma, Sketch)
• Experience conducting user research and usability testing
• Understanding of design systems and component libraries
• Knowledge of accessibility standards (WCAG)
• Experience with prototyping and user flows
• Strong collaboration skills with engineering teams

Nice to have:
• Experience with design systems
• Background in visual design
• Experience with HTML/CSS
• Motion design skills

What you'll do:
• Conduct user research and synthesize findings
• Create wireframes, prototypes, and high-fidelity designs
• Design for web, mobile, and responsive experiences
• Collaborate with PMs and engineers on implementation
• Contribute to and evolve our design system
• Advocate for user needs throughout the organization`,
    resume: `UX Designer with 4 years of experience

Skills:
• User research, usability testing
• Wireframing, prototyping
• Figma, Sketch, Principle
• Design systems
• HTML/CSS basics
• Information architecture

Experience:
• Redesigned core user flow increasing conversion by 40%
• Built and maintained design system used by 6 teams
• Conducted 30+ usability tests and user interviews
• Created prototypes for complex feature validation
• Collaborated with engineering on implementation details

Projects:
• Mobile app redesign improving app store rating from 3.2 to 4.6
• Design system documentation and governance
• Accessibility audit and remediation`  },
  
  'product-designer': {
    name: 'Product Designer',
    icon: '✨',
    description: 'Combines UX thinking with visual design to create polished, functional interfaces.',
    jobDescription: `Product Designer

We're seeking a Product Designer who can own the full design process from research to final pixels, creating experiences that are both beautiful and functional.

Requirements:
• 3+ years of product design experience
• Strong portfolio showing visual design and UX work
• Mastery of design tools (Figma essential)
• Experience with design systems and component libraries
• Understanding of responsive and adaptive design
• Experience collaborating with engineers on implementation
• Strong communication and presentation skills
• Understanding of business goals and user needs

Nice to have:
• Experience with motion design and micro-interactions
• Frontend development knowledge
• Experience with design ops
• Background in branding

What you'll do:
• Own design projects from concept to launch
• Create pixel-perfect designs and prototypes
• Collaborate with cross-functional teams
• Maintain and contribute to our design system
• Present design work to stakeholders
• Iterate based on user feedback and data`,
    resume: `Product Designer with 4 years of experience

Skills:
• Visual design, UI design
• UX research and testing
• Figma, Adobe Creative Suite
• Prototyping, motion design
• Design systems
• HTML/CSS

Experience:
• Shipped 15+ features from concept to production
• Maintained design library with 200+ components
• Improved design-to-dev handoff reducing implementation time by 30%
• Created interactive prototypes for stakeholder buy-in
• Led design QA process

Projects:
• Complete product redesign modernizing 10-year-old platform
• Design system used across 3 products
• Marketing website design driving 50% more conversions`  },
  
  'marketing': {
    name: 'Marketing Manager',
    icon: '📢',
    description: 'Plans and executes marketing strategies to grow brand awareness and drive customer acquisition.',
    jobDescription: `Marketing Manager

Join our marketing team to drive growth and build our brand. You'll own campaigns from strategy to execution across multiple channels.

Requirements:
• 4+ years of marketing experience, preferably in B2B tech
• Experience with digital marketing channels (SEO, SEM, social, email)
• Strong analytical skills and experience with marketing analytics
• Experience managing marketing budgets and ROI tracking
• Knowledge of marketing automation tools (HubSpot, Marketo)
• Strong copywriting and content creation skills
• Experience with A/B testing and optimization
• Excellent project management skills

Nice to have:
• Experience in our industry vertical
• Design skills (Canva, basic Photoshop)
• Experience with video marketing
• PR and media relations experience

What you'll do:
• Develop and execute marketing strategies
• Manage campaigns across multiple channels
• Analyze performance and optimize for ROI
• Create compelling content and messaging
• Collaborate with sales on lead generation
• Manage agency and vendor relationships`,
    resume: `Marketing Manager with 5 years of experience

Skills:
• Digital marketing strategy
• SEO, SEM, social media marketing
• Marketing automation (HubSpot, Marketo)
• Google Analytics, attribution modeling
• Content marketing
• Campaign management

Experience:
• Managed $2M annual marketing budget
• Increased qualified leads by 150% YoY
• Built content program generating 10K+ monthly organic visitors
• Launched email campaigns with 35% open rates
• Established partnerships driving 20% of new business

Achievements:
• Award-winning campaign generating $1M pipeline
• Reduced CAC by 40% through channel optimization
• Built marketing team from 2 to 8 people`  },
  
  'sales': {
    name: 'Sales Representative',
    icon: '🤝',
    description: 'Builds relationships with prospects, understands their needs, and closes deals.',
    jobDescription: `Sales Representative

We're looking for a driven Sales Rep to join our growing team. You'll work with prospects to understand their needs and demonstrate the value of our solution.

Requirements:
• 2+ years of B2B sales experience
• Proven track record of meeting or exceeding quota
• Strong communication and presentation skills
• Experience with CRM software (Salesforce, HubSpot)
• Ability to understand complex technical products
• Strong negotiation and closing skills
• Self-motivated with high energy
• Experience with sales methodologies (MEDDPIC, Challenger Sale)

Nice to have:
• Experience in SaaS or tech sales
• Existing network in our target market
• Experience with sales enablement tools
• Background in the industry we serve

What you'll do:
• Prospect and qualify new opportunities
• Conduct discovery calls and product demonstrations
• Build relationships with key decision-makers
• Manage pipeline and forecast accurately
• Negotiate contracts and close deals
• Collaborate with Customer Success on handoffs`,
    resume: `Sales Representative with 3 years of experience

Skills:
• B2B sales, SaaS sales
• Salesforce CRM
• Sales forecasting
• Negotiation, closing
• Cold calling, email outreach
• Product demonstrations

Experience:
• Consistently exceeded 120% of quarterly quota
• Closed $1.5M in ARR over 2 years
• Built pipeline from scratch generating 50+ qualified opps/month
• Managed full sales cycle from prospecting to close
• Maintained 40% win rate on qualified opportunities

Achievements:
• Top performer Q2 2023
• Closed largest deal in company history ($150K ARR)
• Developed sales playbook adopted by entire team`  },
  
  'custom': {
    name: 'Custom Role',
    icon: '📝',
    description: 'Create your own interview scenario by pasting any job description.',
    jobDescription: '',
    resume: ''  }
};

// Demo data (Frontend Developer)
const DEMO_DATA = {
  role: 'frontend-dev',
  jobDescription: ROLE_TEMPLATES['frontend-dev'].jobDescription,
  resume: ROLE_TEMPLATES['frontend-dev'].resume
};

// ============================================
// WIZARD NAVIGATION
// ============================================

function goToStep(step) {
  // Validate current step before proceeding
  if (step > currentStep) {
    if (!validateStep(currentStep)) {
      return;
    }
  }
  
  // Hide current step
  document.getElementById(`step-${currentStep}`).classList.remove('active');
  
  // Update progress bar
  updateProgressBar(step);
  
  // Show new step
  currentStep = step;
  document.getElementById(`step-${currentStep}`).classList.add('active');
  updateSetupNavigationHints();
  
  // Scroll to top
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function updateSetupNavigationHints() {
  const jumpButtons = [1, 2, 3].map((index) => document.getElementById(`jump-step-${index}`));
  jumpButtons.forEach((button, index) => {
    if (!button) {
      return;
    }
    button.classList.toggle('active', index + 1 === currentStep);
  });

  const roleStatus = document.getElementById('setup-status-role');
  const jdStatus = document.getElementById('setup-status-jd');
  const bgStatus = document.getElementById('setup-status-bg');

  const hasRole = Boolean(selectedRole);
  const hasJD = Boolean((document.getElementById('job-description')?.value || '').trim());
  const hasBackground = Boolean((document.getElementById('resume-text')?.value || '').trim());

  roleStatus?.classList.toggle('ready', hasRole);
  jdStatus?.classList.toggle('ready', hasJD);
  bgStatus?.classList.toggle('ready', hasBackground);
}

function jumpToSetupStep(step) {
  const targetStep = Number(step);
  if (!Number.isFinite(targetStep) || targetStep < 1 || targetStep > 3) {
    return;
  }

  if (targetStep > 1 && !selectedRole) {
    const quickConfig = loadQuickStartConfig();
    const fallbackRole = quickConfig?.role && ROLE_TEMPLATES[quickConfig.role]
      ? quickConfig.role
      : 'frontend-dev';
    selectRole(fallbackRole);
  }

  if (targetStep === 3) {
    const jd = (document.getElementById('job-description')?.value || '').trim();
    if (!jd) {
      loadExample('jd', { notify: false });
    }
  }

  goToStep(targetStep);
}

function updateProgressBar(step) {
  // Update dots
  for (let i = 1; i <= 3; i++) {
    const dot = document.getElementById(`progress-${i}`);
    const line = document.getElementById(`line-${i}`);
    
    if (i < step) {
      dot.className = 'progress-dot completed';
      dot.innerHTML = '✓';
      if (line) line.classList.add('completed');
    } else if (i === step) {
      dot.className = 'progress-dot active';
      dot.innerHTML = i;
      if (line) line.classList.remove('completed');
    } else {
      dot.className = 'progress-dot pending';
      dot.innerHTML = i;
      if (line) line.classList.remove('completed');
    }
  }
}

function validateStep(step) {
  if (step === 1) {
    if (!selectedRole) {
      showNotification('Please select a role to continue', 'error');
      return false;
    }
    return true;
  }
  return true;
}

// ============================================
// ROLE SELECTION
// ============================================

function selectRole(roleKey) {
  selectedRole = roleKey;
  
  // Update UI
  document.querySelectorAll('.role-card').forEach(card => {
    card.classList.remove('selected');
  });
  document.querySelector(`[data-role="${roleKey}"]`)?.classList.add('selected');
  
  // Show preview
  const template = ROLE_TEMPLATES[roleKey];
  if (template && roleKey !== 'custom') {
    document.getElementById('preview-title').textContent = template.name;
    document.getElementById('preview-description').textContent = template.description;
    document.getElementById('selected-role-preview').classList.remove('hidden');
  } else {
    document.getElementById('selected-role-preview').classList.add('hidden');
  }
  
  // Enable continue button
  document.getElementById('btn-step-1').disabled = false;
  updateSetupNavigationHints();
}

// ============================================
// ROLE DETECTION FROM JOB DESCRIPTION
// ============================================

function handleJDInput(textarea) {
  const text = textarea.value;
  updateCharCount('jd-char-count', text.length);
  updateSetupNavigationHints();
  
  // Debounce detection
  clearTimeout(window.detectionTimeout);
  window.detectionTimeout = setTimeout(() => {
    detectRoleFromJD(text);
  }, 1000);
}

function handleJDPaste(event) {
  // Handle paste
  setTimeout(() => {
    const textarea = event.target;
    const text = textarea.value;
    updateCharCount('jd-char-count', text.length);
    detectRoleFromJD(text);
    updateSetupNavigationHints();
  }, 0);
}

function setupJobDescriptionUpload() {
  const dropZone = document.getElementById('jd-drop-zone');
  const fileInput = document.getElementById('jd-file-input');
  const uploadButton = document.getElementById('jd-upload-button');

  if (!dropZone || !fileInput || !uploadButton) {
    return;
  }

  uploadButton.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async (event) => {
    const [file] = event.target.files || [];
    if (file) {
      await loadTextFileIntoTextarea(file, 'job-description', 'jd-char-count');
    }
    event.target.value = '';
  });

  ['dragenter', 'dragover'].forEach((eventName) => {
    dropZone.addEventListener(eventName, (event) => {
      event.preventDefault();
      dropZone.classList.add('drag-over');
    });
  });

  ['dragleave', 'dragend', 'drop'].forEach((eventName) => {
    dropZone.addEventListener(eventName, (event) => {
      event.preventDefault();
      dropZone.classList.remove('drag-over');
    });
  });

  dropZone.addEventListener('drop', async (event) => {
    const [file] = event.dataTransfer?.files || [];
    if (file) {
      await loadTextFileIntoTextarea(file, 'job-description', 'jd-char-count');
    }
  });
}

async function loadTextFileIntoTextarea(file, textareaId, countId) {
  const isTextFile = file.type.startsWith('text/') || /\.(txt|md)$/i.test(file.name);

  if (!isTextFile) {
    showNotification('Please upload a .txt or .md file.', 'error');
    return;
  }

  try {
    const text = await file.text();
    const textarea = document.getElementById(textareaId);
    textarea.value = text;
    updateCharCount(countId, text.length);
    detectRoleFromJD(text);
    updateSetupNavigationHints();
    showNotification(`${file.name} loaded`, 'success');
  } catch (error) {
    console.error('Failed to read file:', error);
    showNotification('Failed to read the selected file.', 'error');
  }
}

function detectRoleFromJD(text) {
  if (!text || text.length < 100) {
    hideDetectedRole();
    return;
  }
  
  const textLower = text.toLowerCase();
  let bestMatch = null;
  let bestScore = 0;
  
  // Keywords for each role
  const roleKeywords = {
    'frontend-dev': ['frontend', 'front-end', 'react', 'angular', 'vue', 'javascript', 'typescript', 'css', 'ui developer', 'web developer', 'client-side'],
    'backend-dev': ['backend', 'back-end', 'server-side', 'api', 'database', 'python', 'java', 'node.js', 'golang', 'microservices'],
    'fullstack-dev': ['full stack', 'full-stack', 'frontend and backend', 'end-to-end', 'mern', 'mean'],
    'mobile-dev': ['mobile', 'ios', 'android', 'swift', 'kotlin', 'react native', 'flutter', 'app developer'],
    'devops': ['devops', 'sre', 'infrastructure', 'kubernetes', 'docker', 'ci/cd', 'aws', 'cloud', 'terraform'],
    'data-scientist': ['data scientist', 'machine learning', 'ml', 'python', 'tensorflow', 'pytorch', 'statistics', 'algorithms'],
    'product-manager': ['product manager', 'product owner', 'roadmap', 'user stories', 'agile', 'stakeholder', 'requirements'],
    'ux-designer': ['ux designer', 'user experience', 'wireframes', 'usability', 'user research', 'information architecture'],
    'product-designer': ['product designer', 'ui/ux', 'visual design', 'figma', 'design system'],
    'marketing': ['marketing', 'campaign', 'seo', 'sem', 'content', 'social media', 'brand'],
    'sales': ['sales', 'account executive', 'quota', 'prospecting', 'closing', 'crm', 'pipeline']
  };
  
  for (const [role, keywords] of Object.entries(roleKeywords)) {
    let score = 0;
    for (const keyword of keywords) {
      if (textLower.includes(keyword)) {
        score++;
      }
    }
    
    if (score > bestScore) {
      bestScore = score;
      bestMatch = role;
    }
  }
  
  // Only show if we have a confident match (2+ keywords)
  if (bestMatch && bestScore >= 2) {
    showDetectedRole(bestMatch);
  } else {
    hideDetectedRole();
  }
}

function showDetectedRole(roleKey) {
  if (detectedRole === roleKey) return;
  
  detectedRole = roleKey;
  const template = ROLE_TEMPLATES[roleKey];
  
  document.getElementById('detected-role-name').textContent = template.name;
  document.getElementById('detected-role-banner').classList.remove('hidden');
  
  // Only auto-fill when the field is empty so we never overwrite pasted content
  const jdTextarea = document.getElementById('job-description');
  if (!jdTextarea.value.trim()) {
    showNotification(`Detected ${template.name} role! Template loaded.`, 'success');

    setTimeout(() => {
      jdTextarea.value = template.jobDescription;
      updateCharCount('jd-char-count', template.jobDescription.length);
      updateSetupNavigationHints();
    }, 500);
  }
}

function hideDetectedRole() {
  detectedRole = null;
  document.getElementById('detected-role-banner').classList.add('hidden');
}

function clearDetectedRole() {
  hideDetectedRole();
  document.getElementById('job-description').value = '';
  updateCharCount('jd-char-count', 0);
  updateSetupNavigationHints();
}

// ============================================
// RESUME INPUT
// ============================================

function handleResumeInput(textarea) {
  updateCharCount('resume-char-count', textarea.value.length);
  updateSetupNavigationHints();
}

// ============================================
// EXAMPLE LOADING
// ============================================

function loadExample(type, options = {}) {
  const shouldNotify = options.notify !== false;
  const role = detectedRole || selectedRole || 'frontend-dev';
  let template = ROLE_TEMPLATES[role] || ROLE_TEMPLATES['frontend-dev'];

  if (type === 'jd' && (!template.jobDescription || !template.jobDescription.trim())) {
    template = ROLE_TEMPLATES['frontend-dev'];
  }

  if (type === 'resume' && (!template.resume || !template.resume.trim())) {
    template = ROLE_TEMPLATES['frontend-dev'];
  }
  
  if (type === 'jd') {
    document.getElementById('job-description').value = template.jobDescription;
    updateCharCount('jd-char-count', template.jobDescription.length);
    if (shouldNotify) {
      showNotification('Example job description loaded', 'success');
    }
  } else if (type === 'resume') {
    document.getElementById('resume-text').value = template.resume;
    updateCharCount('resume-char-count', template.resume.length);
    if (shouldNotify) {
      showNotification('Example background loaded', 'success');
    }
  }

  updateSetupNavigationHints();
  updatePracticeContextNote();
}

function startQuickDemo() {
  selectRole(DEMO_DATA.role);
  
  // Fill in the data
  document.getElementById('job-description').value = DEMO_DATA.jobDescription;
  document.getElementById('resume-text').value = DEMO_DATA.resume;
  
  // Update counts
  updateCharCount('jd-char-count', DEMO_DATA.jobDescription.length);
  updateCharCount('resume-char-count', DEMO_DATA.resume.length);
  updateSetupNavigationHints();
  
  // Show notification
  showNotification('Demo data loaded! Starting interview...', 'success');
  
  // Start interview after short delay
  setTimeout(() => {
    startInterview();
  }, 1000);
}

// ============================================
// UTILITY FUNCTIONS
// ============================================

function updateCharCount(elementId, count) {
  const element = document.getElementById(elementId);
  if (element) {
    element.textContent = `${count.toLocaleString()} chars`;
  }
}

function formatTimer(totalSeconds) {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safeSeconds / 60);
  const seconds = safeSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function formatShortDateTime(timestampMs) {
  const date = new Date(timestampMs);
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function getRoleNameForHistory(roleKey) {
  if (!roleKey) {
    return 'Technical Hiring Manager';
  }

  return ROLE_TEMPLATES[roleKey]?.name || 'Technical Hiring Manager';
}

function updateInterviewMetaUI() {
  const difficultyLabel = document.getElementById('interview-difficulty-label');
  if (difficultyLabel) {
    difficultyLabel.textContent = DIFFICULTY_LABELS[selectedDifficulty] || DIFFICULTY_LABELS.standard;
  }

  const targetLabel = document.getElementById('interview-target');
  if (targetLabel) {
    targetLabel.textContent = `/ ${formatTimer(targetDurationMinutes * 60)}`;
  }

  const languageLabel = document.getElementById('interview-language-label');
  if (languageLabel) {
    languageLabel.textContent = LANGUAGE_LABELS[selectedLanguage] || LANGUAGE_LABELS.en;
  }
}

function countWordsInText(text) {
  const normalized = String(text || '').trim();
  if (!normalized) {
    return 0;
  }
  return normalized.split(/\s+/).length;
}

function normalizeKeyword(keyword) {
  return String(keyword || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s\-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractJDKeywords(jobDescription, maxItems = 15) {
  const stopwords = new Set([
    'the', 'and', 'for', 'with', 'that', 'this', 'will', 'your', 'from', 'you', 'have', 'are', 'our', 'role', 'team', 'work', 'years', 'experience', 'skills', 'strong', 'using', 'ability', 'required', 'preferred'
  ]);

  const words = String(jobDescription || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s\-]/g, ' ')
    .split(/\s+/)
    .filter((word) => word.length > 3 && !stopwords.has(word));

  const frequencies = new Map();
  for (const word of words) {
    frequencies.set(word, (frequencies.get(word) || 0) + 1);
  }

  return Array.from(frequencies.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxItems)
    .map(([word]) => word);
}

function detectSTAR(text) {
  if (selectedLanguage !== 'en') {
    return { s: false, t: false, a: false, r: false };
  }

  const normalized = String(text || '');
  return {
    s: STAR_PATTERNS.s.test(normalized),
    t: STAR_PATTERNS.t.test(normalized),
    a: STAR_PATTERNS.a.test(normalized),
    r: STAR_PATTERNS.r.test(normalized)
  };
}

function countFillerWords(text) {
  if (selectedLanguage !== 'en') {
    return 0;
  }

  const normalized = String(text || '').toLowerCase().replace(/i\'d like to/g, 'id-like-to');
  if (!normalized) {
    return 0;
  }

  const matches = normalized.match(FILLER_WORD_REGEX);
  return matches ? matches.length : 0;
}

function countHedgingWords(text) {
  if (selectedLanguage !== 'en') {
    return 0;
  }

  const normalized = String(text || '').toLowerCase();
  if (!normalized) {
    return 0;
  }

  const matches = normalized.match(HEDGING_WORD_REGEX);
  return matches ? matches.length : 0;
}

function scoreAudioConfidence(samples) {
  if (!Array.isArray(samples) || samples.length < 4) {
    return null;
  }

  const mean = samples.reduce((sum, value) => sum + value, 0) / samples.length;
  const variance = samples.reduce((sum, value) => sum + Math.pow(value - mean, 2), 0) / samples.length;
  const normalizedVar = Math.min(0.08, variance) / 0.08;
  const confidence = Math.max(1, Math.min(5, 5 - normalizedVar * 4));
  return Number(confidence.toFixed(1));
}

function computeAnalyticsSnapshot() {
  const totalConversationWords = realtimeFeedbackState.totalUserWords + realtimeFeedbackState.totalAiWords;
  const talkRatioUserPct = totalConversationWords > 0
    ? (realtimeFeedbackState.totalUserWords / totalConversationWords) * 100
    : 0;
  const talkRatioAiPct = Math.max(0, 100 - talkRatioUserPct);

  const elapsedMinutes = realtimeFeedbackState.firstUserTurnAtMs && realtimeFeedbackState.lastUserTurnAtMs
    ? Math.max((realtimeFeedbackState.lastUserTurnAtMs - realtimeFeedbackState.firstUserTurnAtMs) / 60000, 0.25)
    : 0;
  const speakingPaceWpm = elapsedMinutes > 0
    ? Math.round(realtimeFeedbackState.totalUserWords / elapsedMinutes)
    : 0;

  const responseLatencyMsAvg = realtimeFeedbackState.responseLatencyMsPerQuestion.length > 0
    ? realtimeFeedbackState.responseLatencyMsPerQuestion.reduce((sum, value) => sum + value, 0) / realtimeFeedbackState.responseLatencyMsPerQuestion.length
    : 0;

  const starCoveragePct = realtimeFeedbackState.starByAnswer.length > 0
    ? realtimeFeedbackState.starByAnswer.reduce((sum, entry) => {
        const score = [entry.s, entry.t, entry.a, entry.r].filter(Boolean).length;
        return sum + (score / 4) * 100;
      }, 0) / realtimeFeedbackState.starByAnswer.length
    : 0;

  const topicCoveragePct = realtimeFeedbackState.topicKeywords.length > 0
    ? (realtimeFeedbackState.mentionedKeywords.size / realtimeFeedbackState.topicKeywords.length) * 100
    : 0;

  const audioConfidenceAvg = realtimeFeedbackState.audioConfidenceSamples.length > 0
    ? realtimeFeedbackState.audioConfidenceSamples.reduce((sum, value) => sum + value, 0) / realtimeFeedbackState.audioConfidenceSamples.length
    : 0;

  return {
    responseLatencyMsAvg,
    responseLatencyMsPerQuestion: [...realtimeFeedbackState.responseLatencyMsPerQuestion],
    talkRatioUserPct,
    talkRatioAiPct,
    speakingPaceWpm,
    fillerCount: realtimeFeedbackState.fillerCount,
    hedgingCount: realtimeFeedbackState.hedgingCount,
    longPauseCount: realtimeFeedbackState.longPauseCount,
    starCoveragePct,
    topicCoveragePct,
    topicCoverageText: `${realtimeFeedbackState.mentionedKeywords.size} of ${realtimeFeedbackState.topicKeywords.length} key terms mentioned`,
    topicKeywords: [...realtimeFeedbackState.topicKeywords],
    mentionedKeywords: Array.from(realtimeFeedbackState.mentionedKeywords),
    audioConfidenceAvg,
    perQuestion: realtimeFeedbackState.starByAnswer.map((entry, index) => ({
      questionSummary: entry.questionSummary || `Question ${index + 1}`,
      responseLatencyMs: realtimeFeedbackState.responseLatencyMsPerQuestion[index],
      answerWords: entry.answerWords,
      star: { s: entry.s, t: entry.t, a: entry.a, r: entry.r },
      scoreHint: Math.max(1, Math.min(5, Math.round((entry.answerWords || 0) / 8) || 1))
    }))
  };
}

function updateRealtimeSignalsUI() {
  const paceValue = document.getElementById('signal-speaking-pace');
  const paceHint = document.getElementById('signal-speaking-pace-hint');
  const answerValue = document.getElementById('signal-answer-length');
  const answerHint = document.getElementById('signal-answer-length-hint');
  const fillerValue = document.getElementById('signal-filler-count');
  const fillerHint = document.getElementById('signal-filler-count-hint');
  const latencyValue = document.getElementById('signal-response-latency');
  const latencyHint = document.getElementById('signal-response-latency-hint');
  const talkRatioValue = document.getElementById('signal-talk-ratio');
  const talkRatioHint = document.getElementById('signal-talk-ratio-hint');
  const starValue = document.getElementById('signal-star-checklist');
  const starHint = document.getElementById('signal-star-checklist-hint');
  const hedgingValue = document.getElementById('signal-hedging-count');
  const hedgingHint = document.getElementById('signal-hedging-count-hint');
  const pauseValue = document.getElementById('signal-silence-gaps');
  const pauseHint = document.getElementById('signal-silence-gaps-hint');
  const topicValue = document.getElementById('signal-topic-coverage');
  const topicHint = document.getElementById('signal-topic-coverage-hint');
  const confidenceValue = document.getElementById('signal-audio-confidence');
  const confidenceHint = document.getElementById('signal-audio-confidence-hint');

  if (!paceValue || !paceHint || !answerValue || !answerHint || !fillerValue || !fillerHint) {
    return;
  }

  if (realtimeFeedbackState.userTurnCount === 0 || !realtimeFeedbackState.firstUserTurnAtMs || !realtimeFeedbackState.lastUserTurnAtMs) {
    paceValue.textContent = '-';
    paceHint.textContent = 'Starts after your first responses';
    answerValue.textContent = '-';
    answerHint.textContent = 'Measured from your latest response';
    fillerValue.textContent = '0';
    fillerHint.textContent = 'Cumulative count this interview';
    return;
  }

  const elapsedMinutes = Math.max(
    (realtimeFeedbackState.lastUserTurnAtMs - realtimeFeedbackState.firstUserTurnAtMs) / 60000,
    0.25
  );
  const wordsPerMinute = Math.round(realtimeFeedbackState.totalUserWords / elapsedMinutes);

  let paceBucket = 'Balanced';
  let paceBucketHint = 'Great conversational pacing';
  if (wordsPerMinute < 90) {
    paceBucket = 'Slow';
    paceBucketHint = 'Try adding slightly more detail per answer';
  } else if (wordsPerMinute > 155) {
    paceBucket = 'Fast';
    paceBucketHint = 'Consider brief pauses to improve clarity';
  }
  paceValue.textContent = `${wordsPerMinute} wpm · ${paceBucket}`;
  paceHint.textContent = paceBucketHint;

  const lastWords = realtimeFeedbackState.lastAnswerWords;
  let answerBucket = 'Balanced';
  let answerBucketHint = 'Good level of detail';
  if (lastWords < 12) {
    answerBucket = 'Short';
    answerBucketHint = 'Add context, actions, and outcomes';
  } else if (lastWords > 40) {
    answerBucket = 'Long';
    answerBucketHint = 'Trim to the strongest points first';
  }
  answerValue.textContent = `${lastWords} words · ${answerBucket}`;
  answerHint.textContent = answerBucketHint;

  fillerValue.textContent = String(realtimeFeedbackState.fillerCount);
  if (selectedLanguage !== 'en') {
    fillerHint.textContent = 'Filler detection currently tuned for English';
  } else {
    fillerHint.textContent = realtimeFeedbackState.fillerCount <= 2
      ? 'Nice verbal clarity so far'
      : 'Watch repeated fillers while answering';
  }

  if (latencyValue && latencyHint) {
    const averageLatency = realtimeFeedbackState.responseLatencyMsPerQuestion.length > 0
      ? realtimeFeedbackState.responseLatencyMsPerQuestion.reduce((sum, value) => sum + value, 0) / realtimeFeedbackState.responseLatencyMsPerQuestion.length
      : 0;
    if (averageLatency === 0) {
      latencyValue.textContent = '-';
      latencyHint.textContent = 'Measured after each AI question';
    } else {
      const seconds = averageLatency / 1000;
      const bucket = seconds < 3 ? 'Green' : seconds < 6 ? 'Yellow' : 'Red';
      latencyValue.textContent = `${seconds.toFixed(1)}s · ${bucket}`;
      latencyHint.textContent = seconds < 3
        ? 'Fast response pace'
        : seconds < 6
          ? 'Moderate response pacing'
          : 'Long delays after prompts';
    }
  }

  if (talkRatioValue && talkRatioHint) {
    const totalWords = realtimeFeedbackState.totalUserWords + realtimeFeedbackState.totalAiWords;
    if (totalWords === 0) {
      talkRatioValue.textContent = '-';
      talkRatioHint.textContent = 'Tracks candidate vs interviewer airtime';
    } else {
      const userPct = Math.round((realtimeFeedbackState.totalUserWords / totalWords) * 100);
      const aiPct = Math.max(0, 100 - userPct);
      talkRatioValue.textContent = `You ${userPct}% / AI ${aiPct}%`;
      talkRatioHint.textContent = userPct < 45
        ? 'Try expanding your answers'
        : userPct > 75
          ? 'Allow more interviewer guidance'
          : 'Balanced conversation share';
    }
  }

  if (starValue && starHint) {
    const currentStar = realtimeFeedbackState.starByAnswer.at(-1);
    if (!currentStar) {
      starValue.textContent = 'S- T- A- R-';
      starHint.textContent = 'Updates after each answer';
    } else {
      starValue.textContent = `S${currentStar.s ? 'OK' : 'NO'} T${currentStar.t ? 'OK' : 'NO'} A${currentStar.a ? 'OK' : 'NO'} R${currentStar.r ? 'OK' : 'NO'}`;
      const score = [currentStar.s, currentStar.t, currentStar.a, currentStar.r].filter(Boolean).length;
      starHint.textContent = score >= 3 ? 'Strong STAR structure' : 'Add clearer STAR structure';
    }
  }

  if (hedgingValue && hedgingHint) {
    hedgingValue.textContent = String(realtimeFeedbackState.hedgingCount);
    hedgingHint.textContent = selectedLanguage !== 'en'
      ? 'Hedging detection tuned for English'
      : realtimeFeedbackState.hedgingCount <= 2
        ? 'Direct language so far'
        : 'Try more decisive phrasing';
  }

  if (pauseValue && pauseHint) {
    pauseValue.textContent = String(realtimeFeedbackState.longPauseCount);
    pauseHint.textContent = realtimeFeedbackState.longPauseCount === 0
      ? 'No long pauses detected'
      : `${realtimeFeedbackState.longPauseCount} pause(s) over 4 seconds`;
  }

  if (topicValue && topicHint) {
    if (realtimeFeedbackState.topicKeywords.length === 0) {
      topicValue.textContent = '-';
      topicHint.textContent = 'Topic coverage starts after JD parsing';
    } else {
      topicValue.textContent = `${realtimeFeedbackState.mentionedKeywords.size}/${realtimeFeedbackState.topicKeywords.length}`;
      topicHint.textContent = 'Key JD terms mentioned';
    }
  }

  if (confidenceValue && confidenceHint) {
    const latestConfidence = realtimeFeedbackState.audioConfidenceSamples.at(-1);
    if (typeof latestConfidence !== 'number') {
      confidenceValue.textContent = '-';
      confidenceHint.textContent = 'Derived from vocal steadiness';
    } else {
      confidenceValue.textContent = `${latestConfidence.toFixed(1)} / 5`;
      confidenceHint.textContent = latestConfidence >= 3.5
        ? 'Steady vocal confidence'
        : 'Try steadier vocal cadence';
    }
  }
}

function resetRealtimeSignals() {
  if (realtimeFeedbackState.longPauseTimer) {
    clearTimeout(realtimeFeedbackState.longPauseTimer);
  }
  realtimeFeedbackState = {
    userTurnCount: 0,
    totalUserWords: 0,
    totalAiWords: 0,
    firstUserTurnAtMs: null,
    lastUserTurnAtMs: null,
    lastAnswerWords: 0,
    fillerCount: 0,
    hedgingCount: 0,
    responseLatencyMsPerQuestion: [],
    pendingQuestionAtMs: null,
    longPauseCount: 0,
    longPauseEvents: [],
    longPauseTimer: null,
    topicKeywords: [],
    mentionedKeywords: new Set(),
    starByAnswer: [],
    audioConfidenceSamples: [],
    currentAnswerAudioSamples: [],
    currentAnswerIndex: 0,
    isThinking: false
  };
  updateRealtimeSignalsUI();
}

function updateRealtimeFeedbackFromUserText(text) {
  const normalized = String(text || '').replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return;
  }

  const now = Date.now();
  const words = countWordsInText(normalized);
  const fillers = countFillerWords(normalized);
  const hedges = countHedgingWords(normalized);
  const star = detectSTAR(normalized);

  if (realtimeFeedbackState.pendingQuestionAtMs) {
    const latency = Math.max(0, now - realtimeFeedbackState.pendingQuestionAtMs);
    realtimeFeedbackState.responseLatencyMsPerQuestion.push(latency);
    if (latency < 2500) {
      triggerAvatarReaction('lean');
    }
    realtimeFeedbackState.pendingQuestionAtMs = null;
  }

  if (realtimeFeedbackState.longPauseTimer) {
    clearTimeout(realtimeFeedbackState.longPauseTimer);
    realtimeFeedbackState.longPauseTimer = null;
  }

  realtimeFeedbackState.userTurnCount += 1;
  realtimeFeedbackState.totalUserWords += words;
  realtimeFeedbackState.lastAnswerWords = words;
  realtimeFeedbackState.fillerCount += fillers;
  realtimeFeedbackState.hedgingCount += hedges;
  realtimeFeedbackState.starByAnswer.push({
    ...star,
    answerWords: words,
    questionSummary: lastAIQuestionSummary || 'Latest interviewer prompt'
  });

  if (realtimeFeedbackState.topicKeywords.length > 0) {
    const normalizedAnswer = normalizeKeyword(normalized);
    realtimeFeedbackState.topicKeywords.forEach((keyword) => {
      if (normalizedAnswer.includes(keyword)) {
        realtimeFeedbackState.mentionedKeywords.add(keyword);
      }
    });
  }

  if (realtimeFeedbackState.currentAnswerAudioSamples.length > 0) {
    const confidenceScore = scoreAudioConfidence(realtimeFeedbackState.currentAnswerAudioSamples);
    if (typeof confidenceScore === 'number') {
      realtimeFeedbackState.audioConfidenceSamples.push(confidenceScore);
    }
    realtimeFeedbackState.currentAnswerAudioSamples = [];
  }

  realtimeFeedbackState.isThinking = true;
  updateAvatarState();
  if (!realtimeFeedbackState.firstUserTurnAtMs) {
    realtimeFeedbackState.firstUserTurnAtMs = now;
  }
  realtimeFeedbackState.lastUserTurnAtMs = now;

  updateRealtimeSignalsUI();
}

function updateFocusAreaSummary() {
  const summary = document.getElementById('focus-area-summary');
  if (!summary) {
    return;
  }

  if (!selectedFocusAreas.length) {
    summary.textContent = 'Balanced interview mix';
    return;
  }

  if (selectedFocusAreas.length <= 2) {
    summary.textContent = selectedFocusAreas.join(' · ');
    return;
  }

  summary.textContent = `${selectedFocusAreas.length} focus areas selected`;
}

function updateInterviewTimerDisplay() {
  const timerLabel = document.getElementById('interview-timer');
  if (!timerLabel) {
    return;
  }

  let elapsedMs = interviewElapsedMs;
  if (interviewStartedAtMs) {
    elapsedMs = Date.now() - interviewStartedAtMs;
  }

  timerLabel.textContent = formatTimer(elapsedMs / 1000);
}

function resetInterviewTimer() {
  if (interviewTimerInterval) {
    clearInterval(interviewTimerInterval);
    interviewTimerInterval = null;
  }
  interviewStartedAtMs = null;
  interviewElapsedMs = 0;
  updateInterviewTimerDisplay();
}

function startInterviewTimerIfNeeded() {
  if (interviewStartedAtMs) {
    return;
  }

  interviewStartedAtMs = Date.now();
  updateInterviewTimerDisplay();
  interviewTimerInterval = setInterval(updateInterviewTimerDisplay, 1000);
}

function stopInterviewTimer() {
  if (interviewStartedAtMs) {
    interviewElapsedMs = Date.now() - interviewStartedAtMs;
  }

  if (interviewTimerInterval) {
    clearInterval(interviewTimerInterval);
    interviewTimerInterval = null;
  }

  interviewStartedAtMs = null;
  updateInterviewTimerDisplay();
  return interviewElapsedMs;
}

function updateReportMeta(durationMs) {
  const reportMeta = document.getElementById('report-meta');
  if (!reportMeta) {
    return;
  }

  if (typeof durationMs !== 'number' || durationMs <= 0) {
    reportMeta.textContent = 'Performance analysis and feedback';
    return;
  }

  const languageLabel = LANGUAGE_LABELS[selectedLanguage] || LANGUAGE_LABELS.en;
  reportMeta.textContent = `${DIFFICULTY_LABELS[selectedDifficulty] || 'Standard'} mode · ${languageLabel} · ${formatTimer(durationMs / 1000)} completed`;
}

function updateReportMetaFromHistory(entry) {
  const reportMeta = document.getElementById('report-meta');
  if (!reportMeta || !entry) {
    return;
  }

  const difficultyLabel = DIFFICULTY_LABELS[entry.difficulty] || 'Standard';
  const languageLabel = LANGUAGE_LABELS[entry.language] || LANGUAGE_LABELS.en;
  const durationLabel = entry.durationMs > 0 ? formatTimer(entry.durationMs / 1000) : '00:00';
  reportMeta.textContent = `${difficultyLabel} mode · ${languageLabel} · ${durationLabel} completed · ${formatShortDateTime(entry.createdAt)}`;
}

function readHistoryState() {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) {
      return { version: HISTORY_STORAGE_VERSION, items: [] };
    }

    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return { version: HISTORY_STORAGE_VERSION, items: [] };
    }

    const version = Number(parsed.version);
    const items = Array.isArray(parsed.items) ? parsed.items : [];
    if (version !== HISTORY_STORAGE_VERSION) {
      return { version: HISTORY_STORAGE_VERSION, items: [] };
    }

    return { version: HISTORY_STORAGE_VERSION, items };
  } catch (error) {
    console.error('Failed to read interview history:', error);
    return { version: HISTORY_STORAGE_VERSION, items: [] };
  }
}

function writeHistoryState(items) {
  try {
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify({
      version: HISTORY_STORAGE_VERSION,
      items
    }));
  } catch (error) {
    console.error('Failed to write interview history:', error);
    showNotification('Could not save interview history (storage unavailable).', 'error');
  }
}

function getHistoryItems() {
  const { items } = readHistoryState();
  return items
    .filter((item) => item && typeof item === 'object' && typeof item.id === 'string')
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
}

function extractScoreFromReport(report) {
  const match = String(report || '').match(/(\d+(?:\.\d+)?)\s*\/\s*10/);
  if (!match) {
    return null;
  }

  const score = Number.parseFloat(match[1]);
  if (!Number.isFinite(score)) {
    return null;
  }

  return Math.max(0, Math.min(10, score));
}

function extractRecommendationFromReport(report) {
  const text = String(report || '');
  const sectionMatch = text.match(/##\s+Final Recommendation([\s\S]*)$/i);
  if (sectionMatch?.[1]) {
    const bulletMatch = sectionMatch[1].match(/-\s+(.+)/);
    if (bulletMatch?.[1]) {
      return bulletMatch[1].trim();
    }
  }

  return null;
}

function addInterviewToHistory(report, durationMs, replayId = null) {
  const safeDuration = Number.isFinite(durationMs) ? Math.max(0, Math.floor(durationMs)) : 0;
  const config = activeInterviewConfig || {};
  const analyticsSummary = computeAnalyticsSnapshot();
  analyticsSummary.averageAnswerWords = realtimeFeedbackState.userTurnCount > 0
    ? realtimeFeedbackState.totalUserWords / realtimeFeedbackState.userTurnCount
    : 0;
  const score = extractScoreFromReport(report);
  const previousComparison = buildPreviousComparisonSummary(analyticsSummary, score);
  analyticsSummary.previousSessionComparison = previousComparison;
  window.currentReportScore = score;

  const historyEntry = {
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    roleKey: config.roleKey || null,
    roleName: config.roleName || getRoleNameForHistory(null),
    difficulty: config.difficulty || 'standard',
    focusAreas: Array.isArray(config.focusAreas) ? config.focusAreas : [],
    language: config.language || 'en',
    persona: config.persona || 'professional',
    sessionMode: config.sessionMode || 'standard',
    livePracticeStyle: config.livePracticeStyle || 'guided',
    targetDurationMinutes: Number(config.targetDurationMinutes) || 30,
    durationMs: safeDuration,
    score,
    recommendation: extractRecommendationFromReport(report),
    replayId,
    analyticsSummary,
    jdCoverageSummary: {
      keywords: analyticsSummary.topicKeywords || [],
      mentioned: analyticsSummary.mentionedKeywords || [],
      coveragePct: analyticsSummary.topicCoveragePct || 0
    },
    comparisonToPrevious: previousComparison,
    report
  };

  const current = getHistoryItems();
  const updated = [historyEntry, ...current].slice(0, HISTORY_MAX_ITEMS);
  writeHistoryState(updated);
  renderInterviewHistory();
}

function computeHistoryTrend(scoredItems) {
  if (scoredItems.length < 4) {
    return '-';
  }

  const recent = scoredItems.slice(0, 3);
  const previous = scoredItems.slice(3, 6);
  if (previous.length === 0) {
    return '-';
  }

  const recentAvg = recent.reduce((sum, item) => sum + item.score, 0) / recent.length;
  const previousAvg = previous.reduce((sum, item) => sum + item.score, 0) / previous.length;
  const delta = recentAvg - previousAvg;

  if (delta >= 0.35) {
    return 'Up';
  }

  if (delta <= -0.35) {
    return 'Down';
  }

  return 'Steady';
}

function openHistoryReport(entryId) {
  const entry = getHistoryItems().find((item) => item.id === entryId);
  if (!entry) {
    showNotification('Could not find that history entry.', 'error');
    return;
  }

  renderReport(entry.report);
  window.currentReport = entry.report;
  updateReportMetaFromHistory(entry);
  if (entry.replayId) {
    loadReplayFromIndexedDB(entry.replayId).then((replay) => {
      if (replay) {
        renderReplayPanel(replay);
      }
    });
  } else {
    document.getElementById('replay-section')?.classList.add('hidden');
  }
  showNotification('Loaded report from interview history.', 'success');
}

function deleteHistoryEntry(entryId) {
  const current = getHistoryItems();
  const updated = current.filter((item) => item.id !== entryId);
  writeHistoryState(updated);
  renderInterviewHistory();
  showNotification('History entry deleted.', 'success');
}

function clearInterviewHistory() {
  const current = getHistoryItems();
  if (current.length === 0) {
    showNotification('Interview history is already empty.', 'info');
    return;
  }

  if (!confirm('Clear all saved interview history?')) {
    return;
  }

  writeHistoryState([]);
  renderInterviewHistory();
  showNotification('Interview history cleared.', 'success');
}

function renderInterviewHistory() {
  const list = document.getElementById('history-list');
  const totalEl = document.getElementById('history-total');
  const avgEl = document.getElementById('history-avg-score');
  const trendEl = document.getElementById('history-trend');

  if (!list || !totalEl || !avgEl || !trendEl) {
    return;
  }

  const items = getHistoryItems();
  totalEl.textContent = String(items.length);

  const scoredItems = items.filter((item) => Number.isFinite(item.score)).map((item) => ({ ...item, score: Number(item.score) }));
  if (scoredItems.length === 0) {
    avgEl.textContent = '-';
  } else {
    const average = scoredItems.reduce((sum, item) => sum + item.score, 0) / scoredItems.length;
    avgEl.textContent = `${average.toFixed(1)}/10`;
  }
  trendEl.textContent = computeHistoryTrend(scoredItems);

  const fragment = document.createDocumentFragment();

  if (items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'p-6 text-sm text-[var(--text-secondary)] text-center';
    empty.textContent = 'No interviews saved yet.';
    fragment.appendChild(empty);
    list.replaceChildren(fragment);
    return;
  }

  for (const item of items) {
    const row = document.createElement('div');
    row.className = 'p-4 sm:p-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between';

    const meta = document.createElement('div');
    meta.className = 'min-w-0';

    const title = document.createElement('p');
    title.className = 'font-medium text-[var(--text-primary)] truncate';
    const languageLabel = LANGUAGE_LABELS[item.language] || LANGUAGE_LABELS.en;
    title.textContent = `${item.roleName || getRoleNameForHistory(item.roleKey)} · ${DIFFICULTY_LABELS[item.difficulty] || 'Standard'} · ${languageLabel}`;

    const details = document.createElement('p');
    details.className = 'text-xs text-[var(--text-secondary)]';
    const duration = item.durationMs > 0 ? formatTimer(item.durationMs / 1000) : '00:00';
    const focusSummary = Array.isArray(item.focusAreas) && item.focusAreas.length > 0
      ? item.focusAreas.join(', ')
      : 'balanced';
    const personaLabel = PERSONA_LABELS[item.persona] || PERSONA_LABELS.professional;
    const modeLabel = item.sessionMode === 'practice-live'
      ? `live practice (${item.livePracticeStyle || 'guided'})`
      : 'standard mode';
    details.textContent = `${formatShortDateTime(item.createdAt)} · ${duration} · ${modeLabel} · focus: ${focusSummary} · ${personaLabel}`;

    const score = document.createElement('p');
    score.className = 'text-xs text-[var(--text-muted)] mt-1';
    score.textContent = Number.isFinite(item.score)
      ? `Score: ${Number(item.score).toFixed(1)}/10${item.recommendation ? ` · ${item.recommendation}` : ''}`
      : `Score: not parsed${item.recommendation ? ` · ${item.recommendation}` : ''}`;

    meta.append(title, details, score);

    const actions = document.createElement('div');
    actions.className = 'flex gap-2 shrink-0';

    const openBtn = document.createElement('button');
    openBtn.className = 'btn-secondary !py-2 !px-3 text-xs';
    openBtn.textContent = 'Open';
    openBtn.addEventListener('click', () => openHistoryReport(item.id));

    const deleteBtn = document.createElement('button');
    deleteBtn.className = 'btn-secondary !py-2 !px-3 text-xs border-[#C45B3C] text-[#C45B3C]';
    deleteBtn.textContent = 'Delete';
    deleteBtn.addEventListener('click', () => deleteHistoryEntry(item.id));

    actions.append(openBtn, deleteBtn);
    row.append(meta, actions);
    fragment.appendChild(row);
  }

  list.replaceChildren(fragment);
}

function buildPreviousComparisonSummary(currentMetrics, currentScore) {
  const previous = getHistoryItems()[0];
  if (!previous || !previous.analyticsSummary) {
    return { hadPrevious: false };
  }

  const prev = previous.analyticsSummary;
  const current = currentMetrics || {};

  return {
    hadPrevious: true,
    scoreDelta: Number.isFinite(currentScore) && Number.isFinite(previous.score)
      ? Number(currentScore) - Number(previous.score)
      : undefined,
    answerLengthDelta: Number.isFinite(current.averageAnswerWords) && Number.isFinite(prev.averageAnswerWords)
      ? Number(current.averageAnswerWords) - Number(prev.averageAnswerWords)
      : undefined,
    fillerDelta: Number.isFinite(current.fillerCount) && Number.isFinite(prev.fillerCount)
      ? Number(current.fillerCount) - Number(prev.fillerCount)
      : undefined,
    starDelta: Number.isFinite(current.starCoveragePct) && Number.isFinite(prev.starCoveragePct)
      ? Number(current.starCoveragePct) - Number(prev.starCoveragePct)
      : undefined,
    previousSummary: `${previous.roleName || 'Previous role'} · ${(previous.score ?? 'n/a')}/10 · ${(prev.fillerCount ?? 'n/a')} fillers`
  };
}

function saveSessionSnapshot() {
  if (!isRecording || !sessionId || !sessionToken) {
    return;
  }

  const snapshot = {
    version: 1,
    savedAt: Date.now(),
    sessionId,
    sessionToken,
    activeInterviewConfig,
    selectedRole,
    selectedDifficulty,
    selectedLanguage,
    selectedPersona,
    selectedSessionMode,
    selectedLivePracticeStyle,
    selectedFocusAreas,
    targetDurationMinutes,
    interviewStartedAtMs,
    interviewElapsedMs,
    transcript: clientTranscriptLog.slice(-80)
  };

  try {
    localStorage.setItem(SESSION_RESUME_STORAGE_KEY, JSON.stringify(snapshot));
  } catch (error) {
    console.error('Failed to save session snapshot:', error);
  }
}

function clearSessionSnapshot() {
  try {
    localStorage.removeItem(SESSION_RESUME_STORAGE_KEY);
  } catch {
    // ignore
  }
}

function startSessionSnapshotPersistence() {
  if (sessionSnapshotTimer) {
    clearInterval(sessionSnapshotTimer);
  }
  sessionSnapshotTimer = setInterval(saveSessionSnapshot, 5000);
}

function stopSessionSnapshotPersistence() {
  if (sessionSnapshotTimer) {
    clearInterval(sessionSnapshotTimer);
    sessionSnapshotTimer = null;
  }
}

function readPendingSessionSnapshot() {
  try {
    const raw = localStorage.getItem(SESSION_RESUME_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return null;
    }
    if (Date.now() - Number(parsed.savedAt || 0) > SESSION_RESUME_TTL_MS) {
      clearSessionSnapshot();
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function resumeInterruptedInterview() {
  const snapshot = readPendingSessionSnapshot();
  if (!snapshot?.sessionId || !snapshot?.sessionToken) {
    showNotification('No resumable session was found.', 'error');
    return;
  }

  try {
    sessionId = snapshot.sessionId;
    sessionToken = snapshot.sessionToken;
    selectedRole = snapshot.selectedRole || null;
    selectedDifficulty = snapshot.selectedDifficulty || 'standard';
    selectedLanguage = snapshot.selectedLanguage || 'en';
    selectedPersona = snapshot.selectedPersona || 'professional';
    selectedSessionMode = snapshot.selectedSessionMode === 'practice-live' ? 'practice-live' : 'standard';
    selectedLivePracticeStyle = snapshot.selectedLivePracticeStyle === 'challenge' ? 'challenge' : 'guided';
    selectedFocusAreas = Array.isArray(snapshot.selectedFocusAreas) ? snapshot.selectedFocusAreas : [];
    targetDurationMinutes = Number(snapshot.targetDurationMinutes) || 30;
    activeInterviewConfig = snapshot.activeInterviewConfig || null;
    interviewStartedAtMs = typeof snapshot.interviewStartedAtMs === 'number' ? snapshot.interviewStartedAtMs : null;
    interviewElapsedMs = typeof snapshot.interviewElapsedMs === 'number' ? snapshot.interviewElapsedMs : 0;
    clientTranscriptLog = Array.isArray(snapshot.transcript) ? snapshot.transcript : [];

    mediaStream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        sampleRate: AUDIO_INPUT_SAMPLE_RATE,
        channelCount: AUDIO_CHANNELS,
        volume: 1.0
      }
    });

    document.getElementById('user-video').srcObject = mediaStream;
    await startMediaProcessing();
    await setupWebSockets();
    ensureAvatarAnimationLoop();
    applyPersonaAvatarStyle();
    avatarState = 'listening';
    updateAvatarState();

    navigateTo('interview');
    resetLiveCoachPanel();

    const transcript = document.getElementById('transcript');
    transcript.innerHTML = '';
    clientTranscriptLog.forEach((entry) => renderTranscriptMessage(entry.role, entry.text));

    isRecording = true;
    updateInterviewMetaUI();
    updateInterviewTimerDisplay();
    startSessionSnapshotPersistence();
    showNotification('Session resumed after reconnect.', 'success');
  } catch (error) {
    console.error('Failed to resume session:', error);
    showNotification('Could not resume previous session.', 'error');
  }
}

function maybeShowResumeBanner() {
  const snapshot = readPendingSessionSnapshot();
  const resumeCard = document.getElementById('home-resume-card');
  if (!resumeCard) {
    return;
  }
  if (snapshot?.sessionId && snapshot?.sessionToken) {
    resumeCard.classList.remove('hidden');
    const metaEl = document.getElementById('home-resume-meta');
    if (metaEl && snapshot.config?.roleKey) {
      metaEl.textContent = getRoleNameForHistory(snapshot.config.roleKey) + ' · transcript preserved';
    }
  } else {
    resumeCard.classList.add('hidden');
  }
}

function dismissResumeBanner() {
  clearSessionSnapshot();
  document.getElementById('home-resume-card')?.classList.add('hidden');
}

function openReplayDB() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) {
      reject(new Error('IndexedDB not supported'));
      return;
    }

    const request = indexedDB.open('interviewReplayDB', 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('replays')) {
        db.createObjectStore('replays', { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function saveReplayToIndexedDB(replayRecord) {
  try {
    if (!replayState.db) {
      replayState.db = await openReplayDB();
    }

    const tx = replayState.db.transaction('replays', 'readwrite');
    tx.objectStore('replays').put(replayRecord);
    await new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve(null);
      tx.onerror = () => reject(tx.error);
    });
    replayState.latestReplayId = replayRecord.id;
  } catch (error) {
    console.error('Failed to save replay:', error);
  }
}

async function loadReplayFromIndexedDB(replayId) {
  try {
    if (!replayState.db) {
      replayState.db = await openReplayDB();
    }
    const tx = replayState.db.transaction('replays', 'readonly');
    const request = tx.objectStore('replays').get(replayId);
    return await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
  } catch (error) {
    console.error('Failed to load replay:', error);
    return null;
  }
}

function startReplayRecording() {
  if (!mediaStream || !window.MediaRecorder) {
    return;
  }

  try {
    teardownReplayMixing();

    replayState.chunks = [];
    replayState.startAtMs = Date.now();
    const micTrack = mediaStream.getAudioTracks()[0];

    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) {
      return;
    }

    replayState.mixContext = new AudioContextClass({
      sampleRate: AUDIO_CONFIG.sampleRate,
      latencyHint: 'interactive'
    });
    replayState.mixDestination = replayState.mixContext.createMediaStreamDestination();

    if (micTrack) {
      replayState.micSourceNode = replayState.mixContext.createMediaStreamSource(new MediaStream([micTrack]));
      replayState.micGainNode = replayState.mixContext.createGain();
      replayState.micGainNode.gain.value = 1;
      replayState.micSourceNode.connect(replayState.micGainNode);
      replayState.micGainNode.connect(replayState.mixDestination);
    }

    if (audioOutputContext && audioEngine.masterGain) {
      replayState.aiCaptureDestination = audioOutputContext.createMediaStreamDestination();
      audioEngine.masterGain.connect(replayState.aiCaptureDestination);

      const aiTrack = replayState.aiCaptureDestination.stream.getAudioTracks()[0];
      if (aiTrack) {
        replayState.aiSourceNode = replayState.mixContext.createMediaStreamSource(new MediaStream([aiTrack]));
        replayState.aiGainNode = replayState.mixContext.createGain();
        replayState.aiGainNode.gain.value = 1;
        replayState.aiSourceNode.connect(replayState.aiGainNode);
        replayState.aiGainNode.connect(replayState.mixDestination);
      }
    }

    const mixedTrack = replayState.mixDestination.stream.getAudioTracks()[0];
    if (!mixedTrack) {
      teardownReplayMixing();
      return;
    }

    if (replayState.mixContext.state === 'suspended') {
      replayState.mixContext.resume().catch(() => {});
    }

    replayState.mediaRecorder = new MediaRecorder(new MediaStream([mixedTrack]), { mimeType: 'audio/webm' });
    replayState.mediaRecorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        replayState.chunks.push(event.data);
      }
    };
    replayState.mediaRecorder.start(1000);
  } catch (error) {
    console.error('Replay recording unavailable:', error);
  }
}

async function stopReplayRecording() {
  if (!replayState.mediaRecorder) {
    teardownReplayMixing();
    return null;
  }

  const recorder = replayState.mediaRecorder;
  replayState.mediaRecorder = null;

  await new Promise((resolve) => {
    recorder.onstop = () => resolve(null);
    recorder.stop();
  });

  teardownReplayMixing();

  if (replayState.chunks.length === 0) {
    return null;
  }

  const blob = new Blob(replayState.chunks, { type: 'audio/webm' });
  const id = crypto.randomUUID();
  return {
    id,
    createdAt: Date.now(),
    durationMs: interviewElapsedMs,
    transcript: clientTranscriptLog.slice(-200),
    blob
  };
}

function teardownReplayMixing() {
  if (replayState.micSourceNode) {
    replayState.micSourceNode.disconnect();
    replayState.micSourceNode = null;
  }

  if (replayState.aiSourceNode) {
    replayState.aiSourceNode.disconnect();
    replayState.aiSourceNode = null;
  }

  if (replayState.micGainNode) {
    replayState.micGainNode.disconnect();
    replayState.micGainNode = null;
  }

  if (replayState.aiGainNode) {
    replayState.aiGainNode.disconnect();
    replayState.aiGainNode = null;
  }

  if (replayState.aiCaptureDestination && audioEngine.masterGain) {
    try {
      audioEngine.masterGain.disconnect(replayState.aiCaptureDestination);
    } catch {
      // Connection may already be removed when the audio context closes.
    }
  }

  if (replayState.aiCaptureDestination) {
    replayState.aiCaptureDestination.stream.getTracks().forEach((track) => track.stop());
    replayState.aiCaptureDestination = null;
  }

  if (replayState.mixDestination) {
    replayState.mixDestination.stream.getTracks().forEach((track) => track.stop());
    replayState.mixDestination = null;
  }

  if (replayState.mixContext) {
    replayState.mixContext.close().catch(() => {});
    replayState.mixContext = null;
  }
}

function renderReplayPanel(replayRecord) {
  const player = document.getElementById('replay-audio-player');
  const timeline = document.getElementById('replay-transcript-list');
  const section = document.getElementById('replay-section');
  if (!player || !timeline || !section || !replayRecord) {
    return;
  }

  section.classList.remove('hidden');
  player.src = URL.createObjectURL(replayRecord.blob);
  timeline.replaceChildren();

  const startTs = replayRecord.transcript.length > 0
    ? replayRecord.transcript[0].timestamp
    : Date.now();

  replayRecord.transcript.forEach((entry) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'w-full text-left p-2 rounded hover:bg-[var(--bg-secondary)] text-xs';
    const atMs = Math.max(0, (entry.timestamp || startTs) - startTs);
    button.textContent = `[${formatTimer(atMs / 1000)}] ${entry.role === 'user' ? 'You' : entry.role === 'ai' ? 'AI' : 'System'}: ${entry.text}`;
    button.addEventListener('click', () => {
      player.currentTime = atMs / 1000;
      player.play().catch(() => {});
    });
    timeline.appendChild(button);
  });
}

async function startSetupPreview() {
  const previewVideo = document.getElementById('setup-camera-preview');
  const previewStatus = document.getElementById('preview-status');
  const toggleButton = document.getElementById('preview-toggle-btn');

  if (!previewVideo || !previewStatus || !toggleButton) {
    return;
  }

  if (setupPreviewStream) {
    previewVideo.srcObject = setupPreviewStream;
    previewStatus.textContent = 'Preview active';
    toggleButton.textContent = 'Stop Preview';
    return;
  }

  try {
    setupPreviewStream = await navigator.mediaDevices.getUserMedia({
      video: {
        width: { ideal: 1280 },
        height: { ideal: 720 },
        facingMode: 'user'
      },
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        sampleRate: AUDIO_INPUT_SAMPLE_RATE,
        channelCount: AUDIO_CHANNELS,
        volume: 1.0
      }
    });

    previewVideo.srcObject = setupPreviewStream;
    previewStatus.textContent = 'Preview active';
    toggleButton.textContent = 'Stop Preview';
  } catch (error) {
    console.error('Failed to start setup preview:', error);
    previewStatus.textContent = 'Preview unavailable — check camera/mic permissions';
    showNotification('Could not start preview. Allow camera and microphone access.', 'error');
  }
}

function stopSetupPreview() {
  const previewVideo = document.getElementById('setup-camera-preview');
  const previewStatus = document.getElementById('preview-status');
  const toggleButton = document.getElementById('preview-toggle-btn');

  if (setupPreviewStream) {
    setupPreviewStream.getTracks().forEach((track) => track.stop());
    setupPreviewStream = null;
  }

  if (previewVideo) {
    previewVideo.srcObject = null;
  }
  if (previewStatus) {
    previewStatus.textContent = 'Preview not started';
  }
  if (toggleButton) {
    toggleButton.textContent = 'Start Preview';
  }
}

function consumeSetupPreviewStreamForInterview() {
  if (!setupPreviewStream) {
    return null;
  }

  const stream = setupPreviewStream;
  setupPreviewStream = null;

  const previewVideo = document.getElementById('setup-camera-preview');
  const previewStatus = document.getElementById('preview-status');
  const toggleButton = document.getElementById('preview-toggle-btn');

  if (previewVideo) {
    previewVideo.srcObject = null;
  }
  if (previewStatus) {
    previewStatus.textContent = 'Preview moved into interview';
  }
  if (toggleButton) {
    toggleButton.textContent = 'Start Preview';
  }

  return stream;
}

function toggleSetupPreview() {
  if (setupPreviewStream) {
    stopSetupPreview();
    return;
  }

  void startSetupPreview();
}

function handleDifficultyChange(selectElement) {
  const nextValue = String(selectElement?.value || 'standard').toLowerCase();
  selectedDifficulty = DIFFICULTY_LABELS[nextValue] ? nextValue : 'standard';
  updateInterviewMetaUI();
}

function handleTargetDurationChange(selectElement) {
  const parsed = Number.parseInt(selectElement?.value, 10);
  targetDurationMinutes = Number.isFinite(parsed) && parsed > 0 ? parsed : 30;
  updateInterviewMetaUI();
}

function handleLanguageChange(selectElement) {
  const nextValue = String(selectElement?.value || 'en').toLowerCase();
  selectedLanguage = LANGUAGE_LABELS[nextValue] ? nextValue : 'en';
  updateInterviewMetaUI();
}

function handlePersonaChange(selectElement) {
  const nextValue = String(selectElement?.value || 'professional').toLowerCase();
  selectedPersona = PERSONA_LABELS[nextValue] ? nextValue : 'professional';
}

function handleSessionModeChange(selectElement) {
  const nextValue = String(selectElement?.value || 'standard').toLowerCase();
  selectedSessionMode = nextValue === 'practice-live' ? 'practice-live' : 'standard';
  const styleWrap = document.getElementById('live-practice-style-wrap');
  if (styleWrap) {
    styleWrap.classList.toggle('hidden', selectedSessionMode !== 'practice-live');
  }
  resetLiveCoachPanel();
}

function handleLivePracticeStyleChange(selectElement) {
  const nextValue = String(selectElement?.value || 'guided').toLowerCase();
  selectedLivePracticeStyle = nextValue === 'challenge' ? 'challenge' : 'guided';
  resetLiveCoachPanel();
}

function activateLivePracticeMode() {
  const modeSelect = document.getElementById('session-mode');
  if (modeSelect) {
    modeSelect.value = 'practice-live';
    handleSessionModeChange(modeSelect);
  }

  showNotification('Live practice mode enabled. Start interview to get real-time coaching.', 'success');
  goToStep(3);
}

function resetLiveCoachPanel() {
  const panel = document.getElementById('live-practice-coach-panel');
  const status = document.getElementById('live-practice-status');
  const question = document.getElementById('live-practice-question');
  const approach = document.getElementById('live-practice-approach');
  const keypoints = document.getElementById('live-practice-keypoints');
  const pitfalls = document.getElementById('live-practice-pitfalls');
  const example = document.getElementById('live-practice-example');
  const exampleWrap = document.getElementById('live-practice-example-wrap');
  const revealBtn = document.getElementById('live-practice-reveal-btn');

  if (!panel || !status || !question || !approach || !keypoints || !pitfalls || !example || !exampleWrap || !revealBtn) {
    return;
  }

  panel.classList.toggle('hidden', selectedSessionMode !== 'practice-live');
  status.textContent = 'Waiting for the next interviewer question...';
  question.textContent = 'No active question yet.';
  approach.textContent = 'A structured approach will appear here.';
  keypoints.innerHTML = '<li>Guidance appears after each interviewer question.</li>';
  pitfalls.innerHTML = '<li>Pitfall reminders appear with each guidance update.</li>';
  example.textContent = 'An example response will be shown here.';
  exampleWrap.classList.toggle('hidden', selectedLivePracticeStyle === 'challenge');
  revealBtn.classList.toggle('hidden', selectedLivePracticeStyle !== 'challenge');
  lastCoachedQuestion = '';
  liveCoachTurnBuffer = '';
  if (liveCoachDebounceTimer) {
    clearTimeout(liveCoachDebounceTimer);
    liveCoachDebounceTimer = null;
  }
}

function revealPracticeCoachExample() {
  document.getElementById('live-practice-example-wrap')?.classList.remove('hidden');
  document.getElementById('live-practice-reveal-btn')?.classList.add('hidden');
}

function isLikelyInterviewQuestion(text) {
  const normalized = String(text || '').trim().toLowerCase();
  if (!normalized || normalized.length < 12) {
    return false;
  }

  if (normalized.includes('?')) {
    return true;
  }

  return normalized.includes('?')
    || normalized.startsWith('tell me')
    || normalized.startsWith('describe')
    || normalized.startsWith('walk me')
    || normalized.startsWith('how would')
    || normalized.startsWith('what would')
    || normalized.startsWith('what is')
    || normalized.startsWith('can you')
    || normalized.startsWith('could you')
    || normalized.startsWith('please explain')
    || normalized.startsWith('share')
    || normalized.startsWith('why')
    || normalized.startsWith('when');
}

function extractCoachQuestionCandidate(text) {
  const normalized = String(text || '').replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return '';
  }

  const sentenceParts = normalized
    .split(/(?<=[?.!])\s+/)
    .map((part) => part.trim())
    .filter(Boolean);

  for (let i = sentenceParts.length - 1; i >= 0; i -= 1) {
    if (sentenceParts[i].includes('?')) {
      return sentenceParts[i].slice(0, 320);
    }
  }

  for (let i = sentenceParts.length - 1; i >= 0; i -= 1) {
    if (isLikelyInterviewQuestion(sentenceParts[i])) {
      return sentenceParts[i].slice(0, 320);
    }
  }

  if (sentenceParts.length > 0) {
    return sentenceParts[sentenceParts.length - 1].slice(0, 320);
  }

  return normalized.slice(0, 320);
}

function queueLiveCoachFromAiTranscript(text) {
  if (selectedSessionMode !== 'practice-live') {
    return;
  }

  const normalized = String(text || '').replace(/\s+/g, ' ').trim();
  if (!normalized || normalized.length < 8) {
    return;
  }

  if (!liveCoachTurnBuffer) {
    liveCoachTurnBuffer = normalized;
  } else if (normalized.startsWith(liveCoachTurnBuffer)) {
    liveCoachTurnBuffer = normalized;
  } else if (!liveCoachTurnBuffer.includes(normalized)) {
    liveCoachTurnBuffer = `${liveCoachTurnBuffer} ${normalized}`.trim();
  }

  if (liveCoachDebounceTimer) {
    clearTimeout(liveCoachDebounceTimer);
  }

  liveCoachDebounceTimer = setTimeout(() => {
    liveCoachDebounceTimer = null;
    const candidate = extractCoachQuestionCandidate(liveCoachTurnBuffer || normalized);
    if (candidate) {
      void requestLiveCoachGuidance(candidate, { force: false });
    }
  }, 1200);
}

async function requestLiveCoachGuidance(questionText, options = {}) {
  if (selectedSessionMode !== 'practice-live') {
    return;
  }

  const normalizedQuestion = String(questionText || '').trim();
  const force = options && options.force === true;
  if (!normalizedQuestion || normalizedQuestion.length < 8) {
    return;
  }
  if (!force && !isLikelyInterviewQuestion(normalizedQuestion)) {
    return;
  }

  const dedupeKey = normalizedQuestion.toLowerCase();
  if (dedupeKey === lastCoachedQuestion) {
    return;
  }

  const status = document.getElementById('live-practice-status');
  if (status) {
    status.textContent = 'Generating live guidance...';
  }

  if (liveCoachRequestInFlight && typeof liveCoachRequestInFlight.abort === 'function') {
    liveCoachRequestInFlight.abort();
  }

  const controller = new AbortController();
  liveCoachRequestInFlight = controller;

  try {
    const response = await fetchWithTimeout('/api/practice/coach', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        question: normalizedQuestion,
        jobDescription: document.getElementById('job-description')?.value || '',
        resumeText: document.getElementById('resume-text')?.value || '',
        focusAreas: selectedFocusAreas,
        language: selectedLanguage,
        style: selectedLivePracticeStyle,
        weakQuestions: practiceModeState.weakQuestionSeeds || []
      })
    }, 45000);

    const data = await response.json();
    if (!response.ok || !data.guidance) {
      throw new Error(data.message || data.error || 'Could not generate guidance');
    }

    const guidance = data.guidance;
    document.getElementById('live-practice-question').textContent = guidance.questionSummary || normalizedQuestion;
    document.getElementById('live-practice-approach').textContent = guidance.quickApproach || 'Use a concise STAR-style structure.';

    const keypointsEl = document.getElementById('live-practice-keypoints');
    keypointsEl.replaceChildren();
    (guidance.keyPoints || []).slice(0, 6).forEach((point) => {
      const li = document.createElement('li');
      li.textContent = point;
      keypointsEl.appendChild(li);
    });
    if (keypointsEl.children.length === 0) {
      const li = document.createElement('li');
      li.textContent = 'Anchor your answer with context, actions, and measurable impact.';
      keypointsEl.appendChild(li);
    }

    const pitfallsEl = document.getElementById('live-practice-pitfalls');
    pitfallsEl.replaceChildren();
    (guidance.pitfalls || []).slice(0, 5).forEach((point) => {
      const li = document.createElement('li');
      li.textContent = point;
      pitfallsEl.appendChild(li);
    });
    if (pitfallsEl.children.length === 0) {
      const li = document.createElement('li');
      li.textContent = 'Avoid vague claims without clear outcomes.';
      pitfallsEl.appendChild(li);
    }

    document.getElementById('live-practice-example').textContent = guidance.exampleAnswer || 'No example answer returned.';

    const exampleWrap = document.getElementById('live-practice-example-wrap');
    const revealBtn = document.getElementById('live-practice-reveal-btn');
    if (selectedLivePracticeStyle === 'challenge') {
      exampleWrap?.classList.add('hidden');
      revealBtn?.classList.remove('hidden');
    } else {
      exampleWrap?.classList.remove('hidden');
      revealBtn?.classList.add('hidden');
    }

    if (status) {
      status.textContent = 'Guidance ready for this question.';
    }
    lastCoachedQuestion = dedupeKey;
  } catch (error) {
    if (error.name === 'AbortError') {
      return;
    }
    console.error('Live coach guidance failed:', error);
    if (status) {
      status.textContent = 'Guidance unavailable for this turn.';
    }
  }
}

function handleFocusAreaChange(inputElement) {
  const focusArea = String(inputElement?.value || '').toLowerCase();
  if (!FOCUS_AREA_OPTIONS.includes(focusArea)) {
    return;
  }

  if (inputElement?.checked) {
    if (!selectedFocusAreas.includes(focusArea)) {
      selectedFocusAreas.push(focusArea);
    }
  } else {
    selectedFocusAreas = selectedFocusAreas.filter((item) => item !== focusArea);
  }

  updateFocusAreaSummary();
}

async function copyReport() {
  if (!window.currentReport) {
    showNotification('No report to copy yet.', 'error');
    return;
  }

  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(window.currentReport);
    } else {
      const tempTextarea = document.createElement('textarea');
      tempTextarea.value = window.currentReport;
      tempTextarea.style.position = 'fixed';
      tempTextarea.style.opacity = '0';
      document.body.appendChild(tempTextarea);
      tempTextarea.select();
      document.execCommand('copy');
      document.body.removeChild(tempTextarea);
    }
    showNotification('Report copied to clipboard.', 'success');
  } catch (error) {
    console.error('Failed to copy report:', error);
    showNotification('Could not copy report. Try Download instead.', 'error');
  }
}

function showNotification(message, type = 'info') {
  // Remove existing notifications
  document.querySelectorAll('.notification').forEach(n => n.remove());
  
  const notification = document.createElement('div');
  notification.className = `notification ${type}`;
  notification.setAttribute('role', 'alert');
  notification.setAttribute('aria-live', 'assertive');
  notification.textContent = message;
  document.body.appendChild(notification);
  
  // Trigger animation
  requestAnimationFrame(() => {
    notification.classList.add('show');
  });
  
  // Remove after delay
  setTimeout(() => {
    notification.classList.remove('show');
    setTimeout(() => notification.remove(), 300);
  }, 4000);
}

// ============================================
// INTERVIEW CORE FUNCTIONS
// ============================================

async function startInterview() {
  const startBtn = document.getElementById('start-btn');
  const loadingIndicator = document.getElementById('loading-indicator');
  const jobDescription = document.getElementById('job-description').value.trim();
  const resumeText = document.getElementById('resume-text').value.trim();
  const roleName = getRoleNameForHistory(selectedRole);
  
  if (!jobDescription) {
    showNotification('Please enter a job description', 'error');
    goToStep(2);
    return;
  }
  
  startBtn.disabled = true;
  loadingIndicator.classList.remove('hidden');
  
  try {
    clearSessionSnapshot();
    resetInterviewTimer();
    updateInterviewMetaUI();
    ensureAvatarAnimationLoop();
    applyPersonaAvatarStyle();
    avatarState = 'listening';
    updateAvatarState();
    activeInterviewConfig = {
      roleKey: selectedRole,
      roleName,
      difficulty: selectedDifficulty,
      focusAreas: [...selectedFocusAreas],
      language: selectedLanguage,
      persona: selectedPersona,
      sessionMode: selectedSessionMode,
      livePracticeStyle: selectedLivePracticeStyle,
      targetDurationMinutes,
      startedAt: Date.now()
    };
    resetRealtimeSignals();
    realtimeFeedbackState.topicKeywords = extractJDKeywords(jobDescription, 15);
    realtimeFeedbackState.mentionedKeywords = new Set();
    resetLiveCoachPanel();
    clientTranscriptLog = [];
    inboundAudioChunkCount = 0;
    lastAudioSeq = 0;
    recentAudioSignatures.clear();
    mediaStream = consumeSetupPreviewStreamForInterview();
    if (!mediaStream) {
      mediaStream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          facingMode: 'user'
        },
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          sampleRate: AUDIO_INPUT_SAMPLE_RATE,
          channelCount: AUDIO_CHANNELS,
          volume: 1.0
        }
      });
    }
    
    const audioTrack = mediaStream.getAudioTracks()[0];
    if (!audioTrack) {
      throw new Error('No microphone access. Please allow microphone and try again.');
    }
    
    const userVideo = document.getElementById('user-video');
    userVideo.srcObject = mediaStream;
    
    const response = await fetchWithTimeout('/api/start-session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jobDescription,
        resumeText: resumeText || null,
        difficulty: selectedDifficulty,
        focusAreas: selectedFocusAreas,
        language: selectedLanguage,
        persona: selectedPersona,
        practiceMode: selectedSessionMode === 'practice-live',
        practiceStyle: selectedLivePracticeStyle
      })
    }, 30000);
    
    const data = await response.json();
    
    if (!response.ok || data.error) {
      const detail = data.details ? `\n\nDetails: ${data.details}` : '';
      throw new Error(`${data.error || 'Failed to start session'}${detail}`);
    }
    
    sessionId = data.sessionId;
    sessionToken = data.sessionToken;
    
    // Initialize local media/audio pipeline first so incoming AI audio
    // from the very first server turn can be decoded and played.
    await startMediaProcessing();
    await setupWebSockets();
    
    // Update UI
    navigateTo('interview');
    saveQuickStartConfig();
    resetLiveCoachPanel();
    
    // Update AI role display
    document.getElementById('ai-role-display').textContent = roleName;
    
    isRecording = true;
    startSessionSnapshotPersistence();
    startReplayRecording();
    
    addToTranscript('system', 'Interview started. The AI interviewer will introduce themselves shortly.');
    
  } catch (error) {
    console.error('Failed to start:', error);
    activeInterviewConfig = null;
    showNotification(error.message, 'error');
    startBtn.disabled = false;
    loadingIndicator.classList.add('hidden');
    
    if (mediaStream) {
      mediaStream.getTracks().forEach(track => track.stop());
      mediaStream = null;
    }
  }
}

let wsReconnectAttempts = 0;
const MAX_WS_RECONNECT_ATTEMPTS = 3;

async function setupWebSockets() {
  return new Promise((resolve, reject) => {
    connectWebSocket(resolve, reject);
  });
}

function connectWebSocket(resolve, reject) {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${protocol}//${window.location.host}/ws/media?sessionId=${encodeURIComponent(sessionId)}&sessionToken=${encodeURIComponent(sessionToken)}`;
  
  mediaSocket = new WebSocket(wsUrl);
  mediaSocket.binaryType = 'arraybuffer';
  
  mediaSocket.onopen = () => {
    console.log('WebSocket connected');
    wsReconnectAttempts = 0;
    resolve();
  };
  
  mediaSocket.onerror = (error) => {
    console.error('WebSocket error:', error);
    if (wsReconnectAttempts === 0) {
      reject(error);
    }
  };
  
  mediaSocket.onclose = (event) => {
    console.log('WebSocket closed:', event.code, event.reason);
    
    if (!event.wasClean && isRecording && wsReconnectAttempts < MAX_WS_RECONNECT_ATTEMPTS) {
      wsReconnectAttempts++;
      setTimeout(() => {
        connectWebSocket(() => {}, () => {});
      }, 1000 * wsReconnectAttempts);
    }
  };
  
  mediaSocket.onmessage = async (event) => {
    try {
      if (event.data instanceof ArrayBuffer) {
        inboundAudioChunkCount += 1;
        if (inboundAudioChunkCount <= 5 || inboundAudioChunkCount % 25 === 0) {
          console.log(`[AudioEngine] Received binary audio chunk #${inboundAudioChunkCount} (${event.data.byteLength} bytes)`);
        }
        await playAudioBytes(new Uint8Array(event.data));
        return;
      }

      const data = JSON.parse(event.data);
      
      if (data.type === 'audio' && data.data) {
        if (Number.isFinite(data.seq)) {
          if (data.seq <= lastAudioSeq) {
            return;
          }
          lastAudioSeq = data.seq;
        }

        inboundAudioChunkCount += 1;
        if (inboundAudioChunkCount <= 5 || inboundAudioChunkCount % 25 === 0) {
          const seqLabel = Number.isFinite(data.seq) ? ` seq=${data.seq}` : '';
          console.log(`[AudioEngine] Received audio chunk #${inboundAudioChunkCount}${seqLabel} (${data.data.length} base64 chars)`);
        }
        await playAudioChunk(data.data);
      } else if (data.type === 'turnComplete') {
        handleTurnComplete();
      } else if (data.type === 'transcript') {
        addToTranscript(data.role, data.text);
      } else if (data.type === 'status') {
        if (data.status === 'disconnected') {
          showNotification('AI disconnected. Please check your connection.', 'error');
          endInterview(true);
        }
      }
    } catch (e) {
      console.error('Error parsing message:', e);
    }
  };
}

async function startMediaProcessing() {
  const canvas = document.getElementById('capture-canvas');
  const userVideo = document.getElementById('user-video');
  
  canvas.width = 640;
  canvas.height = 480;
  
  audioOutputContext = new (window.AudioContext || window.webkitAudioContext)({
    sampleRate: AUDIO_CONFIG.sampleRate,
    latencyHint: 'interactive'
  });
  
  if (audioOutputContext.state === 'suspended') {
    await audioOutputContext.resume();
  }
  
  // Initialize audio engine
  initAudioEngine();
  
  await processAudioInput(mediaStream);
  
  if (audioContext && audioContext.state === 'suspended') {
    await audioContext.resume();
  }
  
  frameInterval = setInterval(() => {
    if (!isRecording) return;
    
    // Check throttling before sending
    if (!shouldSendVideoFrame()) {
      return;
    }
    
    try {
      const ctx = canvas.getContext('2d');
      ctx.drawImage(userVideo, 0, 0, canvas.width, canvas.height);
      const imageData = canvas.toDataURL('image/jpeg', 0.7);
      
      if (mediaSocket && mediaSocket.readyState === WebSocket.OPEN) {
        mediaSocket.send(JSON.stringify({
          type: 'video',
          data: imageData.split(',')[1]
        }));
      }
    } catch (error) {
      console.error('Error capturing frame:', error);
    }
  }, API_CONFIG.videoFrameIntervalMs);
}

async function processAudioInput(stream) {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) {
      throw new Error('Audio not supported in this browser.');
    }
    
    audioContext = new AudioContextClass({
      sampleRate: AUDIO_INPUT_SAMPLE_RATE,
      latencyHint: 'interactive'
    });
    
    const source = audioContext.createMediaStreamSource(stream);
    const bufferSize = 2048;
    audioProcessor = audioContext.createScriptProcessor(bufferSize, AUDIO_CHANNELS, AUDIO_CHANNELS);
    audioCaptureSink = audioContext.createGain();
    audioCaptureSink.gain.value = 0;
    audioInputSource = source;
    
    let audioSendCount = 0;
    let lastLogTime = Date.now();
    
    audioProcessor.onaudioprocess = (e) => {
      if (!isRecording || isMuted) return;
      
      const inputData = e.inputBuffer.getChannelData(0);
      
      let sum = 0;
      let maxVal = 0;
      for (let i = 0; i < inputData.length; i++) {
        const abs = Math.abs(inputData[i]);
        sum += abs;
        if (abs > maxVal) maxVal = abs;
      }
      const averageLevel = sum / inputData.length;
      
      updateAudioLevelMeter(averageLevel);

      if (isRecording && !isMuted && averageLevel > 0.003) {
        realtimeFeedbackState.currentAnswerAudioSamples.push(averageLevel);
        if (realtimeFeedbackState.currentAnswerAudioSamples.length > 1400) {
          realtimeFeedbackState.currentAnswerAudioSamples.shift();
        }
      }
      
      const pcmData = new Int16Array(inputData.length);
      for (let i = 0; i < inputData.length; i++) {
        pcmData[i] = Math.max(-1, Math.min(1, inputData[i])) * 0x7FFF;
      }
      
      const base64Audio = btoa(String.fromCharCode(...new Uint8Array(pcmData.buffer)));
      
      if (mediaSocket && mediaSocket.readyState === WebSocket.OPEN) {
        mediaSocket.send(JSON.stringify({
          type: 'audio',
          data: base64Audio
        }));
        
        audioSendCount++;
        const now = Date.now();
        if (now - lastLogTime > 5000) {
          audioSendCount = 0;
          lastLogTime = now;
        }
      }
    };
    
    source.connect(audioProcessor);
    audioProcessor.connect(audioCaptureSink);
    audioCaptureSink.connect(audioContext.destination);
    
  } catch (error) {
    console.error('Error setting up audio:', error);
  }
}

function updateAudioLevelMeter(level) {
  const meter = document.getElementById('audio-level-meter');
  const text = document.getElementById('audio-level-text');
  
  if (meter) {
    const percentage = Math.min(100, level * 100 * 3);
    meter.style.width = `${percentage}%`;
    
    meter.className = 'audio-meter-fill';
    if (percentage < 30) {
      meter.classList.add('low');
    } else if (percentage < 70) {
      meter.classList.add('mid');
    } else {
      meter.classList.add('high');
    }
    
    if (text) {
      text.textContent = `${Math.round(percentage)}%`;
    }
  }
}

// ============================================
// COMPREHENSIVE AUDIO ENGINE WITH STATE MACHINE
// ============================================

// Audio Playback States
const AudioState = {
  IDLE: 'idle',
  BUFFERING: 'buffering',
  PLAYING: 'playing'
};

// Audio Engine State
let audioEngine = {
  state: AudioState.IDLE,
  bufferQueue: [],
  jitterQueue: [],
  isDecoding: false,
  nextPlayTime: 0,
  currentSource: null,
  masterGain: null,
  isFirstChunk: true,
  turnComplete: false,
  lastChunkTime: 0,
  scheduledSources: new Set(),
  drainTimer: null,
  underrunCount: 0
};

// Initialize Audio Engine
function initAudioEngine() {
  if (!audioOutputContext) return;
  
  // Create master gain node
  audioEngine.masterGain = audioOutputContext.createGain();
  audioEngine.masterGain.gain.value = aiVolume;
  audioEngine.masterGain.connect(audioOutputContext.destination);
  
  console.log('[AudioEngine] Initialized');

  // If chunks arrived before engine init, process them now.
  if (audioEngine.jitterQueue.length > 0) {
    processJitterBuffer();
  }
}

function clearDrainTimer() {
  if (audioEngine.drainTimer) {
    clearTimeout(audioEngine.drainTimer);
    audioEngine.drainTimer = null;
  }
}

function getQueuedBufferDuration() {
  return audioEngine.bufferQueue.reduce((sum, item) => sum + item.buffer.duration, 0);
}

function hasPendingAudio() {
  return (
    audioEngine.jitterQueue.length > 0 ||
    audioEngine.bufferQueue.length > 0 ||
    audioEngine.scheduledSources.size > 0
  );
}

// Decode and queue audio chunk
async function playAudioChunk(audioData) {
  try {
    const binaryString = atob(audioData);
    const bytes = new Uint8Array(binaryString.length);
    for (let i = 0; i < binaryString.length; i++) {
      bytes[i] = binaryString.charCodeAt(i);
    }

    await playAudioBytes(bytes);
  } catch (error) {
    console.error('[AudioEngine] Error queueing audio:', error);
  }
}

async function playAudioBytes(bytes) {
  try {
    // Chunk-level dedupe safety (helps prevent duplicated playback
    // when transport retries or mirrored payloads happen).
    const signature = createAudioChunkSignature(bytes);
    const now = Date.now();
    const lastSeen = recentAudioSignatures.get(signature);
    if (lastSeen && now - lastSeen < 5000) {
      return;
    }
    recentAudioSignatures.set(signature, now);
    if (recentAudioSignatures.size > 400) {
      for (const [key, ts] of recentAudioSignatures) {
        if (now - ts > 15000) {
          recentAudioSignatures.delete(key);
        }
      }
    }

    audioEngine.jitterQueue.push({
      bytes,
      receivedAt: Date.now(),
    });

    startInterviewTimerIfNeeded();
    
    audioEngine.lastChunkTime = Date.now();
    
    // Reset turnComplete if new audio arrives
    if (audioEngine.turnComplete) {
      console.log('[AudioEngine] New audio after turnComplete, resuming');
      audioEngine.turnComplete = false;
      audioEngine.isFirstChunk = true;
    }

    clearDrainTimer();
    
    processJitterBuffer();
    
    // Update UI
    if (realtimeFeedbackState.isThinking) {
      realtimeFeedbackState.isThinking = false;
    }
    if (realtimeFeedbackState.lastAnswerWords >= 30) {
      triggerAvatarReaction('nod');
    }
    updateAvatarState();
    updateAISpeakingState(true);
    
  } catch (error) {
    console.error('[AudioEngine] Error queueing audio:', error);
  }
}

function createAudioChunkSignature(bytes) {
  const len = bytes.length;
  if (len === 0) return 'empty';

  let sum = 0;
  const firstWindow = Math.min(32, len);
  const tailWindow = Math.min(32, len);

  for (let i = 0; i < firstWindow; i++) {
    sum = (sum + bytes[i] * (i + 1)) >>> 0;
  }
  for (let i = 0; i < tailWindow; i++) {
    const idx = len - 1 - i;
    sum = (sum + bytes[idx] * (i + 3)) >>> 0;
  }

  return `${len}:${sum}`;
}

// Decode network chunks as soon as they arrive; scheduling handles smoothing.
async function processJitterBuffer() {
  if (audioEngine.isDecoding || audioEngine.jitterQueue.length === 0) {
    return;
  }

  if (!audioOutputContext || !audioEngine.masterGain) {
    return;
  }
  
  audioEngine.isDecoding = true;

  while (audioEngine.jitterQueue.length > 0) {
    const chunk = audioEngine.jitterQueue.shift();
    
    try {
      const bytes = chunk.bytes;
      if (!bytes || bytes.length < 2) {
        continue;
      }
      
      const sampleCount = Math.floor(bytes.byteLength / 2);
      const channelData = new Float32Array(sampleCount);

      for (let i = 0; i < sampleCount; i++) {
        const sample = (bytes[i * 2] | (bytes[i * 2 + 1] << 8));
        const signedSample = sample >= 0x8000 ? sample - 0x10000 : sample;
        channelData[i] = signedSample / 0x8000;
      }
      
      // Create AudioBuffer
      const audioBuffer = audioOutputContext.createBuffer(
        1, 
        channelData.length, 
        AUDIO_CONFIG.sampleRate
      );
      audioBuffer.copyToChannel(channelData, 0);
      
      audioEngine.bufferQueue.push({
        buffer: audioBuffer,
        isFirst: audioEngine.isFirstChunk,
        decodedAt: Date.now()
      });
      
      audioEngine.isFirstChunk = false;
    } catch (decodeError) {
      console.error('[AudioEngine] Decode error:', decodeError);
    }
  }
  
  audioEngine.isDecoding = false;
  
  checkAndStartPlayback();
}

function maybeFinishPlayback() {
  clearDrainTimer();

  if (!audioEngine.turnComplete || hasPendingAudio()) {
    return;
  }

  audioEngine.drainTimer = setTimeout(() => {
    audioEngine.drainTimer = null;
    if (audioEngine.turnComplete && !hasPendingAudio()) {
      stopPlayback();
    }
  }, AUDIO_CONFIG.drainTimeoutMs);
}

function checkAndStartPlayback() {
  const queuedDuration = getQueuedBufferDuration();
  const minStartSeconds = AUDIO_CONFIG.minStartBufferMs / 1000;
  const resumeSeconds = AUDIO_CONFIG.resumeBufferMs / 1000;

  if (audioEngine.state === AudioState.IDLE) {
    if (queuedDuration >= minStartSeconds || (audioEngine.turnComplete && queuedDuration > 0)) {
      console.log('[AudioEngine] Starting playback, buffer:', queuedDuration.toFixed(3), 's');
      audioEngine.state = AudioState.PLAYING;
      audioEngine.underrunCount = 0;
      scheduleBufferedAudio();
    }
    return;
  }

  if (audioEngine.state === AudioState.BUFFERING) {
    if (queuedDuration >= resumeSeconds || (audioEngine.turnComplete && queuedDuration > 0)) {
      console.log('[AudioEngine] Resuming from underrun, buffer:', queuedDuration.toFixed(3), 's');
      audioEngine.state = AudioState.PLAYING;
      audioEngine.underrunCount = 0;
      scheduleBufferedAudio();
    }
    return;
  }

  scheduleBufferedAudio();
}

function handleScheduledSourceEnded(source) {
  audioEngine.scheduledSources.delete(source);

  if (audioEngine.scheduledSources.size === 0) {
    audioEngine.currentSource = null;
  } else {
    if (audioEngine.bufferQueue.length > 0 && audioEngine.state === AudioState.PLAYING) {
      scheduleBufferedAudio();
    }
    return;
  }

  if (audioEngine.bufferQueue.length > 0) {
    scheduleBufferedAudio();
    return;
  }

  if (audioEngine.turnComplete) {
    maybeFinishPlayback();
    return;
  }

  audioEngine.state = AudioState.BUFFERING;
  audioEngine.underrunCount += 1;
  console.warn(`[AudioEngine] Buffer underrun #${audioEngine.underrunCount}`);
}

function scheduleBufferedAudio() {
  if (!audioOutputContext || audioEngine.state !== AudioState.PLAYING) {
    return;
  }

  const currentTime = audioOutputContext.currentTime;
  const minScheduleLeadSeconds = AUDIO_CONFIG.minScheduleLeadMs / 1000;

  if (audioEngine.nextPlayTime < currentTime + minScheduleLeadSeconds) {
    audioEngine.nextPlayTime = currentTime + minScheduleLeadSeconds;
  }

  while (audioEngine.bufferQueue.length > 0) {
    const { buffer, isFirst } = audioEngine.bufferQueue.shift();
    const source = audioOutputContext.createBufferSource();
    const gainNode = audioOutputContext.createGain();
    const startTime = audioEngine.nextPlayTime;
    const fadeInEndTime = Math.min(startTime + AUDIO_CONFIG.fadeInDuration, startTime + buffer.duration / 2);

    source.buffer = buffer;
    source.connect(gainNode);
    gainNode.connect(audioEngine.masterGain);

    if (isFirst) {
      gainNode.gain.setValueAtTime(0, startTime);
      gainNode.gain.linearRampToValueAtTime(aiVolume, fadeInEndTime);
    } else {
      gainNode.gain.setValueAtTime(aiVolume, startTime);
    }

    source.start(startTime);
    audioEngine.nextPlayTime = startTime + buffer.duration;
    audioEngine.currentSource = source;
    audioEngine.scheduledSources.add(source);

    source.onended = () => {
      handleScheduledSourceEnded(source);
    };
  }

  maybeFinishPlayback();
}

// Stop playback cleanly
function stopPlayback() {
  console.log('[AudioEngine] Stopping playback');
  clearDrainTimer();
  
  audioEngine.state = AudioState.IDLE;
  audioEngine.nextPlayTime = 0;
  audioEngine.isFirstChunk = true;
  audioEngine.turnComplete = false;
  audioEngine.underrunCount = 0;
  audioEngine.scheduledSources.clear();
  
  // Reset master gain for next utterance
  if (audioEngine.masterGain) {
    audioEngine.masterGain.gain.cancelScheduledValues(audioOutputContext.currentTime);
    audioEngine.masterGain.gain.setValueAtTime(aiVolume, audioOutputContext.currentTime);
  }
  
  updateAISpeakingState(false);
}

// Update AI speaking state UI
function updateAISpeakingState(isSpeaking) {
  const avatar = document.getElementById('ai-avatar');
  const audioViz = document.getElementById('ai-audio-viz');
  const speakingText = document.getElementById('ai-speaking-text');
  
  if (isSpeaking) {
    avatar?.classList.add('speaking');
    audioViz?.classList.add('active');
    speakingText?.classList.add('active');
    avatarState = 'speaking';
  } else {
    avatar?.classList.remove('speaking');
    audioViz?.classList.remove('active');
    speakingText?.classList.remove('active');
    avatarState = realtimeFeedbackState.isThinking ? 'thinking' : (isRecording ? 'listening' : 'idle');
  }

  updateAvatarState();
}

function applyPersonaAvatarStyle() {
  const avatar = document.getElementById('ai-avatar');
  if (!avatar) {
    return;
  }
  avatar.dataset.persona = selectedPersona;
}

function ensureAvatarAnimationLoop() {
  if (avatarAnimationHandle) {
    return;
  }

  const loop = () => {
    const avatar = document.getElementById('ai-avatar');
    if (avatar) {
      const now = Date.now() / 1000;
      const head = document.getElementById('avatar-head');
      const mouth = document.getElementById('avatar-mouth');
      const eyes = document.querySelectorAll('.avatar-eye');

      const breathing = 1 + Math.sin(now * 1.2) * 0.01;
      if (head) {
        head.style.transform = `scale(${breathing})`;
      }

      if (mouth) {
        if (avatarState === 'speaking') {
          const openness = 6 + Math.abs(Math.sin(now * 18)) * 8;
          mouth.setAttribute('height', `${openness.toFixed(1)}`);
          mouth.setAttribute('y', `${80 - openness / 2}`);
        } else if (avatarState === 'thinking') {
          const openness = 3 + Math.abs(Math.sin(now * 8)) * 2;
          mouth.setAttribute('height', `${openness.toFixed(1)}`);
          mouth.setAttribute('y', `${80 - openness / 2}`);
        } else {
          mouth.setAttribute('height', '4');
          mouth.setAttribute('y', '78');
        }
      }

      const blinkPhase = Math.abs(Math.sin(now * 0.9));
      const eyeScale = blinkPhase > 0.98 ? 0.25 : 1;
      eyes.forEach((eye) => {
        eye.style.transform = `scaleY(${eyeScale})`;
      });
    }

    avatarAnimationHandle = requestAnimationFrame(loop);
  };

  avatarAnimationHandle = requestAnimationFrame(loop);
}

function stopAvatarAnimationLoop() {
  if (avatarAnimationHandle) {
    cancelAnimationFrame(avatarAnimationHandle);
    avatarAnimationHandle = null;
  }
}

function triggerAvatarReaction(type) {
  const avatar = document.getElementById('ai-avatar');
  if (!avatar) {
    return;
  }

  avatar.classList.remove('react-nod', 'react-tilt', 'react-lean');
  const className = type === 'nod' ? 'react-nod' : type === 'lean' ? 'react-lean' : 'react-tilt';
  avatar.classList.add(className);

  if (avatarReactionTimeout) {
    clearTimeout(avatarReactionTimeout);
  }
  avatarReactionTimeout = setTimeout(() => {
    avatar.classList.remove('react-nod', 'react-tilt', 'react-lean');
  }, 1200);
}

function updateAvatarState() {
  const avatar = document.getElementById('ai-avatar');
  if (!avatar) {
    return;
  }

  applyPersonaAvatarStyle();

  avatar.classList.remove('state-idle', 'state-listening', 'state-thinking', 'state-speaking');
  avatar.classList.add(`state-${avatarState}`);

  const stateLabel = document.getElementById('ai-state-text');
  if (stateLabel) {
    stateLabel.textContent = avatarState === 'speaking'
      ? 'Speaking'
      : avatarState === 'thinking'
        ? 'Thinking'
        : avatarState === 'listening'
          ? 'Listening'
          : 'Idle';
  }
}

// Handle turn complete from server
function handleTurnComplete() {
  console.log('[AudioEngine] Turn complete received');
  audioEngine.turnComplete = true;
  realtimeFeedbackState.pendingQuestionAtMs = Date.now();
  realtimeFeedbackState.isThinking = false;
  updateAvatarState();

  if (selectedSessionMode === 'practice-live') {
    if (liveCoachDebounceTimer) {
      clearTimeout(liveCoachDebounceTimer);
      liveCoachDebounceTimer = null;
    }

    const promptCandidate = extractCoachQuestionCandidate(liveCoachTurnBuffer || lastAIQuestionSummary);
    if (promptCandidate) {
      void requestLiveCoachGuidance(promptCandidate, { force: true });
    } else {
      const status = document.getElementById('live-practice-status');
      if (status) {
        status.textContent = 'Listening for the next clear interviewer prompt...';
      }
    }

    liveCoachTurnBuffer = '';
  }

  if (realtimeFeedbackState.longPauseTimer) {
    clearTimeout(realtimeFeedbackState.longPauseTimer);
  }

  realtimeFeedbackState.longPauseTimer = setTimeout(() => {
    realtimeFeedbackState.longPauseCount += 1;
    realtimeFeedbackState.longPauseEvents.push({ atMs: Date.now(), durationMs: 4000 });
    triggerAvatarReaction('tilt');
    updateRealtimeSignalsUI();
  }, 4000);
  
  // Process any remaining jitter buffer
  processJitterBuffer();

  if (audioEngine.state === AudioState.PLAYING) {
    scheduleBufferedAudio();
  } else {
    maybeFinishPlayback();
  }
}

// Set volume
function setAIVolume(volume) {
  aiVolume = Math.max(0, Math.min(1, volume));
  if (audioEngine.masterGain) {
    audioEngine.masterGain.gain.setTargetAtTime(aiVolume, audioOutputContext.currentTime, 0.1);
  }
}

// Cleanup audio engine
function cleanupAudioEngine() {
  clearDrainTimer();
  
  if (audioEngine.currentSource) {
    try {
      audioEngine.currentSource.stop();
    } catch (e) {}
  }

  for (const source of audioEngine.scheduledSources) {
    try {
      source.stop();
    } catch (e) {}
  }
  
  audioEngine.bufferQueue = [];
  audioEngine.jitterQueue = [];
  audioEngine.state = AudioState.IDLE;
  audioEngine.turnComplete = false;
  audioEngine.isFirstChunk = true;
  audioEngine.scheduledSources.clear();
  audioEngine.nextPlayTime = 0;
  audioEngine.underrunCount = 0;
}

// ============================================
// API EFFICIENCY OPTIMIZATIONS
// ============================================

// Configuration for API optimization
const API_CONFIG = {
  // Video frame frequency (increased from 2s to 4s to reduce API load)
  videoFrameIntervalMs: 4000,
  // Transcript deduplication window
  dedupWindowMs: 1500,
  // Minimum transcript length to send (avoid partial words)
  minTranscriptLength: 1,
  // Batch transcript updates
  transcriptBatchMs: 300,
  // Maximum transcripts per minute (rate limiting)
  maxTranscriptsPerMinute: 240
};

// API rate limiting state
let apiState = {
  transcriptCount: 0,
  transcriptResetTime: Date.now(),
  recentTranscripts: new Map(), // For deduplication
  lastVideoFrameTime: 0,
  transcriptBuffer: [],
  transcriptBatchTimer: null
};

// Reset rate limits periodically
setInterval(() => {
  const now = Date.now();
  if (now - apiState.transcriptResetTime >= 60000) {
    apiState.transcriptCount = 0;
    apiState.transcriptResetTime = now;
    apiState.recentTranscripts.clear();
  }
}, 60000);

// Check if we should process a transcript (deduplication + rate limiting)
function shouldProcessTranscript(text, role) {
  // Rate limit check
  if (apiState.transcriptCount >= API_CONFIG.maxTranscriptsPerMinute) {
    console.log('[API] Rate limit reached, skipping transcript');
    return false;
  }
  
  // Minimum length check
  if (text.length < API_CONFIG.minTranscriptLength) {
    return false;
  }
  
  // Deduplication check
  const key = `${role}:${text.toLowerCase().trim()}`;
  const now = Date.now();
  
  if (apiState.recentTranscripts.has(key)) {
    const lastSeen = apiState.recentTranscripts.get(key);
    if (now - lastSeen < API_CONFIG.dedupWindowMs) {
      console.log('[API] Duplicate transcript detected, skipping');
      return false;
    }
  }
  
  // Track this transcript
  apiState.recentTranscripts.set(key, now);
  apiState.transcriptCount++;
  
  return true;
}

// Batch transcript updates
function batchTranscriptUpdate(role, text) {
  apiState.transcriptBuffer.push({ role, text, timestamp: Date.now() });
  
  // Clear existing timer
  if (apiState.transcriptBatchTimer) {
    clearTimeout(apiState.transcriptBatchTimer);
  }
  
  // Set new timer
  apiState.transcriptBatchTimer = setTimeout(() => {
    flushTranscriptBuffer();
  }, API_CONFIG.transcriptBatchMs);
}

// Flush batched transcripts
function flushTranscriptBuffer() {
  if (apiState.transcriptBuffer.length === 0) return;
  
  // Merge consecutive messages from same role
  const merged = [];
  let current = null;
  
  for (const msg of apiState.transcriptBuffer) {
    if (!current || current.role !== msg.role) {
      if (current) merged.push(current);
      current = { ...msg };
    } else {
      current.text += ' ' + msg.text;
    }
  }
  if (current) merged.push(current);
  
  // Render merged transcripts
  for (const msg of merged) {
    if (shouldProcessTranscript(msg.text, msg.role)) {
      renderTranscriptMessage(msg.role, msg.text);
    }
  }
  
  apiState.transcriptBuffer = [];
  apiState.transcriptBatchTimer = null;
}

// Check if we should send a video frame (throttling)
function shouldSendVideoFrame() {
  const now = Date.now();
  if (now - apiState.lastVideoFrameTime < API_CONFIG.videoFrameIntervalMs) {
    return false;
  }
  apiState.lastVideoFrameTime = now;
  return true;
}

function addToTranscript(role, text) {
  const normalized = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
  if (normalized && (role === 'user' || role === 'ai' || role === 'system')) {
    clientTranscriptLog.push({
      role,
      text: normalized,
      timestamp: Date.now(),
    });
  }

  // Use the batching system for efficiency
  batchTranscriptUpdate(role, normalized || text);
}

function renderTranscriptMessage(role, text) {
  const transcript = document.getElementById('transcript');
  
  const placeholder = transcript.querySelector('.text-center');
  if (placeholder) {
    placeholder.remove();
  }
  
  const messageDiv = document.createElement('div');
  messageDiv.className = `transcript-message ${role}`;
  
  const roleLabel = role === 'user' ? 'You' : role === 'ai' ? 'AI Interviewer' : 'System';

  const roleDiv = document.createElement('div');
  roleDiv.className = 'transcript-role';
  roleDiv.textContent = roleLabel;

  const textDiv = document.createElement('div');
  textDiv.className = 'transcript-text';
  textDiv.textContent = text;

  messageDiv.append(roleDiv, textDiv);
  
  transcript.appendChild(messageDiv);
  const shouldAutoScroll = transcript.dataset.lockScroll !== 'true';
  if (shouldAutoScroll) {
    transcript.scrollTop = transcript.scrollHeight;
  } else {
    showTranscriptJumpPill();
  }

  if (role === 'user') {
    updateRealtimeFeedbackFromUserText(text);
  } else if (role === 'ai') {
    realtimeFeedbackState.totalAiWords += countWordsInText(text);
    queueLiveCoachFromAiTranscript(text);
    const sentence = String(text || '').split(/[?.!]/)[0].trim();
    if (sentence.length > 6) {
      lastAIQuestionSummary = sentence.slice(0, 220);
    }
    realtimeFeedbackState.isThinking = false;
    updateAvatarState();
    updateRealtimeSignalsUI();
  }
}

function showTranscriptJumpPill() {
  const pill = document.getElementById('transcript-jump-pill');
  pill?.classList.remove('hidden');
}

function hideTranscriptJumpPill() {
  const pill = document.getElementById('transcript-jump-pill');
  pill?.classList.add('hidden');
}

function scrollTranscriptToBottom() {
  const transcript = document.getElementById('transcript');
  if (!transcript) {
    return;
  }

  transcript.dataset.lockScroll = 'false';
  transcript.scrollTop = transcript.scrollHeight;
  hideTranscriptJumpPill();
}

function handleTranscriptScroll() {
  const transcript = document.getElementById('transcript');
  if (!transcript) {
    return;
  }

  const threshold = 28;
  const isNearBottom = transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < threshold;
  transcript.dataset.lockScroll = isNearBottom ? 'false' : 'true';

  if (isNearBottom) {
    hideTranscriptJumpPill();
  }
}

function toggleMute() {
  isMuted = !isMuted;
  const muteBtn = document.getElementById('mute-btn');
  const mutedBadge = document.getElementById('muted-badge');
  
  if (isMuted) {
    muteBtn.innerHTML = `
      <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z"/>
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2"/>
      </svg>
      <span>Unmute</span>
    `;
    muteBtn.classList.add('border-[#C45B3C]', 'text-[#C45B3C]');
    mutedBadge?.classList.remove('hidden');
  } else {
    muteBtn.innerHTML = `
      <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z"/>
      </svg>
      <span>Mute</span>
    `;
    muteBtn.classList.remove('border-[#C45B3C]', 'text-[#C45B3C]');
    mutedBadge?.classList.add('hidden');
  }
}

async function endInterview(force = false) {
  if (!isRecording || !sessionId || !sessionToken) return;

  if (!force && !confirm('End interview and generate report?')) {
    return;
  }
  
  isRecording = false;
  if (realtimeFeedbackState.longPauseTimer) {
    clearTimeout(realtimeFeedbackState.longPauseTimer);
    realtimeFeedbackState.longPauseTimer = null;
  }
  if (liveCoachRequestInFlight && typeof liveCoachRequestInFlight.abort === 'function') {
    liveCoachRequestInFlight.abort();
    liveCoachRequestInFlight = null;
  }
  flushTranscriptBuffer();
  const elapsedMs = stopInterviewTimer();
  updateReportMeta(elapsedMs);
  stopSessionSnapshotPersistence();
  saveSessionSnapshot();
  const replayRecord = await stopReplayRecording();
  const analyticsSnapshot = computeAnalyticsSnapshot();
  analyticsSnapshot.averageAnswerWords = realtimeFeedbackState.userTurnCount > 0
    ? realtimeFeedbackState.totalUserWords / realtimeFeedbackState.userTurnCount
    : 0;
  analyticsSnapshot.previousSessionComparison = buildPreviousComparisonSummary(analyticsSnapshot, null);
  
  // Cleanup audio engine
  cleanupLocalInterviewState();
  
  document.getElementById('interview-interface').classList.add('hidden');
  document.getElementById('interview-status').classList.add('hidden');
  navigateTo('report');
  
  try {
    const response = await fetchWithTimeout('/api/end-session', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      },
      body: JSON.stringify({
        sessionId,
        sessionToken,
        clientTranscript: clientTranscriptLog,
        clientMetrics: analyticsSnapshot
      })
    }, 120000);

    const data = await response.json();
    
    if (!response.ok) {
      throw new Error(data.error || 'Failed to generate report');
    }

    if (data.report) {
      const enrichedReport = augmentReportWithClientInsights(data.report, analyticsSnapshot);
      renderReport(enrichedReport);
      window.currentReport = enrichedReport;
      clearSessionSnapshot();
      let replayId = null;
      if (replayRecord) {
        await saveReplayToIndexedDB(replayRecord);
        renderReplayPanel(replayRecord);
        replayId = replayRecord.id;
      }
      addInterviewToHistory(enrichedReport, elapsedMs, replayId);
    } else {
      throw new Error('No report received');
    }
  } catch (error) {
    console.error('Error:', error);
    renderReportError(error.message || 'Unknown error');
  }
  
  sessionId = null;
  sessionToken = null;
  clientTranscriptLog = [];
  lastAudioSeq = 0;
  recentAudioSignatures.clear();
  activeInterviewConfig = null;
}

function cleanupLocalInterviewState() {
  teardownReplayMixing();
  cleanupAudioEngine();
  stopSetupPreview();
  stopSessionSnapshotPersistence();
  stopAvatarAnimationLoop();

  if (frameInterval) {
    clearInterval(frameInterval);
    frameInterval = null;
  }

  if (mediaStream) {
    mediaStream.getTracks().forEach(track => track.stop());
    mediaStream = null;
  }

  if (audioInputSource) {
    audioInputSource.disconnect();
    audioInputSource = null;
  }

  if (audioProcessor) {
    audioProcessor.disconnect();
    audioProcessor = null;
  }

  if (audioCaptureSink) {
    audioCaptureSink.disconnect();
    audioCaptureSink = null;
  }

  if (audioContext) {
    audioContext.close();
    audioContext = null;
  }

  if (audioOutputContext) {
    audioOutputContext.close();
    audioOutputContext = null;
  }

  if (mediaSocket) {
    mediaSocket.close();
    mediaSocket = null;
  }
}

function stripMarkdownDecorators(text) {
  return text
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

function augmentReportWithClientInsights(report, analyticsSnapshot) {
  let nextReport = String(report || '');
  const snapshot = analyticsSnapshot || computeAnalyticsSnapshot();

  if (!/##\s+Communication Analytics/i.test(nextReport)) {
    nextReport += `

## Communication Analytics
| Metric | Value |
| --- | --- |
| Speaking pace (wpm) | ${Math.round(snapshot.speakingPaceWpm || 0)} |
| Fillers | ${snapshot.fillerCount ?? 'n/a'} |
| Hedging phrases | ${snapshot.hedgingCount ?? 'n/a'} |
| Avg response latency (ms) | ${Math.round(snapshot.responseLatencyMsAvg || 0)} |
| Talk ratio user % | ${Math.round(snapshot.talkRatioUserPct || 0)} |
| STAR coverage % | ${Math.round(snapshot.starCoveragePct || 0)} |
| Long pauses | ${snapshot.longPauseCount ?? 'n/a'} |
| Topic coverage | ${snapshot.topicCoverageText || 'n/a'} |
| Audio confidence (1-5) | ${typeof snapshot.audioConfidenceAvg === 'number' ? snapshot.audioConfidenceAvg.toFixed(1) : 'n/a'} |
`;
  }

  if (!/##\s+Before\/After Comparison/i.test(nextReport)) {
    const previous = getHistoryItems()[0];
    if (previous?.analyticsSummary) {
      const prev = previous.analyticsSummary;
      const currentAvgAnswer = realtimeFeedbackState.userTurnCount > 0
        ? realtimeFeedbackState.totalUserWords / realtimeFeedbackState.userTurnCount
        : 0;
      const currentScore = extractScoreFromReport(nextReport);
      const scoreDelta = Number.isFinite(currentScore) && Number.isFinite(previous.score)
        ? currentScore - previous.score
        : null;
      const answerDelta = Number.isFinite(prev.averageAnswerWords)
        ? currentAvgAnswer - prev.averageAnswerWords
        : null;
      const fillerDelta = Number.isFinite(prev.fillerCount)
        ? (snapshot.fillerCount || 0) - prev.fillerCount
        : null;
      const starDelta = Number.isFinite(prev.starCoveragePct)
        ? (snapshot.starCoveragePct || 0) - prev.starCoveragePct
        : null;

      nextReport += `

## Before/After Comparison
| Metric | Delta vs previous |
| --- | --- |
| Score | ${scoreDelta === null ? 'n/a' : `${scoreDelta > 0 ? '+' : ''}${scoreDelta.toFixed(1)}`} |
| Answer length | ${answerDelta === null ? 'n/a' : `${answerDelta > 0 ? '+' : ''}${answerDelta.toFixed(1)}`} |
| Fillers | ${fillerDelta === null ? 'n/a' : `${fillerDelta > 0 ? '+' : ''}${fillerDelta.toFixed(1)}`} |
| STAR usage | ${starDelta === null ? 'n/a' : `${starDelta > 0 ? '+' : ''}${starDelta.toFixed(1)}`} |
`;
    } else {
      nextReport += `

## Before/After Comparison
- This is your first tracked interview in local history.
`;
    }
  }

  return nextReport;
}

function renderReport(report) {
  const container = document.getElementById('report-content');
  const fragment = document.createDocumentFragment();
  const lines = report.split(/\r?\n/);
  let paragraphLines = [];
  let listElement = null;
  let listType = null;
  let tableRows = null;

  const flushParagraph = () => {
    if (paragraphLines.length === 0) return;
    const paragraph = document.createElement('p');
    paragraph.className = 'text-[var(--text-secondary)] mb-4 leading-7';
    paragraph.textContent = stripMarkdownDecorators(paragraphLines.join(' '));
    fragment.appendChild(paragraph);
    paragraphLines = [];
  };

  const flushList = () => {
    if (!listElement) return;
    listElement.classList.add(
      'mb-4',
      'pl-5',
      'text-[var(--text-secondary)]',
      listType === 'ol' ? 'list-decimal' : 'list-disc'
    );
    fragment.appendChild(listElement);
    listElement = null;
    listType = null;
  };

  const flushTable = () => {
    if (!tableRows || tableRows.length === 0) {
      tableRows = null;
      return;
    }

    const wrapper = document.createElement('div');
    wrapper.className = 'overflow-x-auto mb-4';
    const table = document.createElement('table');
    table.className = 'min-w-full text-sm border border-[var(--border)] border-collapse';

    const header = document.createElement('thead');
    const headerRow = document.createElement('tr');
    tableRows[0].forEach((cell) => {
      const th = document.createElement('th');
      th.className = 'border border-[var(--border)] bg-[var(--bg-secondary)] px-3 py-2 text-left font-semibold text-[var(--text-primary)]';
      th.textContent = stripMarkdownDecorators(cell);
      headerRow.appendChild(th);
    });
    header.appendChild(headerRow);
    table.appendChild(header);

    if (tableRows.length > 1) {
      const body = document.createElement('tbody');
      tableRows.slice(1).forEach((row) => {
        const tr = document.createElement('tr');
        row.forEach((cell) => {
          const td = document.createElement('td');
          td.className = 'border border-[var(--border)] px-3 py-2 text-[var(--text-secondary)] align-top';
          td.textContent = stripMarkdownDecorators(cell);
          tr.appendChild(td);
        });
        body.appendChild(tr);
      });
      table.appendChild(body);
    }

    wrapper.appendChild(table);
    fragment.appendChild(wrapper);
    tableRows = null;
  };

  const parseTableCells = (tableLine) => tableLine
    .split('|')
    .map((part) => part.trim())
    .filter((part, index, arr) => !(index === 0 && part === '') && !(index === arr.length - 1 && part === ''));

  for (const rawLine of lines) {
    const line = rawLine.trim();

    if (!line) {
      flushParagraph();
      flushList();
      flushTable();
      continue;
    }

    const headingMatch = line.match(/^(#{1,3})\s+(.*)$/);
    if (headingMatch) {
      flushParagraph();
      flushList();
      flushTable();

      const [, hashes, headingText] = headingMatch;
      const heading = document.createElement(hashes.length === 1 ? 'h1' : hashes.length === 2 ? 'h2' : 'h3');
      heading.textContent = stripMarkdownDecorators(headingText);
      heading.className = hashes.length === 1
        ? 'font-display text-2xl font-bold mb-4 text-[var(--text-primary)]'
        : hashes.length === 2
          ? 'font-display text-lg font-semibold mt-5 mb-3 text-[var(--accent-copper)]'
          : 'font-semibold mt-4 mb-2 text-[var(--text-primary)]';
      fragment.appendChild(heading);
      continue;
    }

    const isTableLine = line.includes('|') && line.startsWith('|') && line.endsWith('|');
    if (isTableLine) {
      flushParagraph();
      flushList();

      const cells = parseTableCells(line);
      if (!tableRows) {
        tableRows = [];
      }

      const separatorOnly = cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell.replace(/\s+/g, '')));
      if (!separatorOnly) {
        tableRows.push(cells);
      }
      continue;
    }

    flushTable();

    const orderedMatch = line.match(/^(\d+)\.\s+(.*)$/);
    if (orderedMatch) {
      flushParagraph();
      if (listType !== 'ol') {
        flushList();
        listElement = document.createElement('ol');
        listType = 'ol';
      }

      const item = document.createElement('li');
      item.className = 'mb-1';
      item.textContent = stripMarkdownDecorators(orderedMatch[2]);
      listElement.appendChild(item);
      continue;
    }

    const unorderedMatch = line.match(/^-\s+(.*)$/);
    if (unorderedMatch) {
      flushParagraph();
      if (listType !== 'ul') {
        flushList();
        listElement = document.createElement('ul');
        listType = 'ul';
      }

      const item = document.createElement('li');
      item.className = 'mb-1';
      item.textContent = stripMarkdownDecorators(unorderedMatch[1]);
      listElement.appendChild(item);
      continue;
    }

    flushList();
    paragraphLines.push(line);
  }

  flushParagraph();
  flushList();
  flushTable();
  container.replaceChildren(fragment);
}

function renderReportError(message) {
  const container = document.getElementById('report-content');
  const wrapper = document.createElement('div');
  wrapper.className = 'text-center py-8 text-[#C45B3C]';

  const title = document.createElement('p');
  title.className = 'font-medium mb-2';
  title.textContent = 'Error generating report';

  const body = document.createElement('p');
  body.className = 'text-sm';
  body.textContent = message;

  wrapper.append(title, body);
  container.replaceChildren(wrapper);
}

function renderHistorySelectionPlaceholder() {
  const container = document.getElementById('report-content');
  if (!container) {
    return;
  }

  const wrapper = document.createElement('div');
  wrapper.className = 'text-center py-10 text-[var(--text-secondary)]';

  const title = document.createElement('p');
  title.className = 'font-medium mb-2 text-[var(--text-primary)]';
  title.textContent = 'Select a past report';

  const body = document.createElement('p');
  body.className = 'text-sm';
  body.textContent = 'Pick an interview from history to reopen feedback, or start a new session.';

  wrapper.append(title, body);
  container.replaceChildren(wrapper);
}

function openHistoryPanel() {
  if (isRecording) {
    showNotification('End the current interview before opening history.', 'info');
    return;
  }
  navigateTo('history');
  renderInterviewHistory();
}

function setupTranscriptEnhancements() {
  const transcript = document.getElementById('transcript');
  if (!transcript) {
    return;
  }
  transcript.dataset.lockScroll = 'false';
  transcript.addEventListener('scroll', handleTranscriptScroll);
}

async function loadLatestReplayIntoPanel() {
  const section = document.getElementById('replay-section');
  if (!section) {
    return;
  }

  try {
    if (!replayState.db) {
      replayState.db = await openReplayDB();
    }

    const tx = replayState.db.transaction('replays', 'readonly');
    const store = tx.objectStore('replays');
    const request = store.getAll();
    const all = await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });

    if (!Array.isArray(all) || all.length === 0) {
      section.classList.add('hidden');
      return;
    }

    const latest = all.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))[0];
    renderReplayPanel(latest);
  } catch (error) {
    console.error('Failed to load latest replay:', error);
  }
}

function openPracticePanel() {
  if (isRecording) {
    showNotification('End the current interview before starting practice mode.', 'info');
    return;
  }
  navigateTo('practice');
  updatePracticeContextNote();
  updatePracticeModeHelp();
}

function closePracticePanel() {
  navigateTo('home');
}

function openSetupForPracticeContext() {
  navigateTo('home');
  showSetupWizard();
  jumpToSetupStep(2);
  showNotification('Update role, job description, or background, then return to Practice Hub.', 'info');
}

function prefillPracticeContext() {
  if (!selectedRole) {
    selectRole('frontend-dev');
  }

  loadExample('jd', { notify: false });

  const hasResume = Boolean((document.getElementById('resume-text')?.value || '').trim());
  if (!hasResume) {
    loadExample('resume', { notify: false });
  }

  updatePracticeContextNote();
  showNotification('Example practice context loaded. You can now generate drills immediately.', 'success');
}

function updatePracticeModeHelp() {
  const help = document.getElementById('practice-mode-help');
  if (!help) {
    return;
  }

  const mode = document.getElementById('practice-mode')?.value || 'guided';
  if (mode === 'blind') {
    help.textContent = 'Blind mode hides the example answer until after scoring, so you practice under realistic recall pressure.';
    return;
  }

  if (mode === 'challenge') {
    help.textContent = 'Challenge mode applies stricter scoring and expects concise, high-signal answers with stronger structure.';
    return;
  }

  help.textContent = 'Guided mode includes a strong example answer and coaching checklist for each drill.';
}

function updatePracticeContextNote() {
  const note = document.getElementById('practice-context-note');
  if (!note) {
    return;
  }

  const roleName = getRoleNameForHistory(selectedRole);
  const jdRaw = document.getElementById('job-description')?.value || '';
  const jobDescription = jdRaw.trim();
  const mode = document.getElementById('practice-mode')?.value || 'guided';
  const modeLabel = mode === 'blind' ? 'Blind' : mode === 'challenge' ? 'Challenge' : 'Guided';
  const countSelect = document.getElementById('practice-question-count');
  const requestedCount = countSelect ? Number.parseInt(countSelect.value, 10) || 6 : 6;

  if (jobDescription) {
    note.textContent = `Generates ${requestedCount} ${modeLabel.toLowerCase()} drill questions for ${roleName}, grounded on your current job description (${jobDescription.length} chars).`;
  } else {
    note.textContent = `Generates ${requestedCount} ${modeLabel.toLowerCase()} role-grounded drill questions for ${roleName}. Add a job description first from Home → Setup to get relevant output.`;
  }
}

function extractWeakQuestionsFromReport(reportText) {
  const text = String(reportText || '');
  const lines = text.split(/\r?\n/);
  const weakQuestions = [];
  for (const line of lines) {
    if (/question\s+\d+/i.test(line) || /what to improve/i.test(line) || /challenging/i.test(line)) {
      const cleaned = line.replace(/^[-#\s]+/, '').trim();
      if (cleaned.length > 12 && cleaned.length < 220) {
        weakQuestions.push(cleaned);
      }
    }
    if (weakQuestions.length >= 8) {
      break;
    }
  }
  return weakQuestions;
}

async function startPracticeFromReport() {
  if (!window.currentReport) {
    showNotification('No current report found. Run an interview first.', 'error');
    return;
  }

  practiceModeState.weakQuestionSeeds = extractWeakQuestionsFromReport(window.currentReport);
  navigateTo('home');
  showSetupWizard();
  const modeSelect = document.getElementById('session-mode');
  if (modeSelect) {
    modeSelect.value = 'practice-live';
    handleSessionModeChange(modeSelect);
  }
  // Open advanced settings so user can see the mode is set
  const advSettings = document.getElementById('advanced-settings');
  if (advSettings) advSettings.classList.remove('hidden');
  const toggle = document.getElementById('advanced-settings-toggle');
  if (toggle) toggle.setAttribute('aria-expanded', 'true');
  goToStep(3);
  showNotification('Live practice mode enabled using weak areas from your last report.', 'success');
}

async function startPracticeMode() {
  const jobDescription = document.getElementById('job-description').value.trim();
  const modeSelect = document.getElementById('practice-mode');
  const mode = modeSelect ? modeSelect.value : 'guided';
  const countSelect = document.getElementById('practice-question-count');
  const requestedCount = countSelect ? Number.parseInt(countSelect.value, 10) : 6;

  if (!jobDescription) {
    showNotification('Add a job description first to generate practice questions.', 'error');
    closePracticePanel();
    goToStep(2);
    return;
  }

  const loading = document.getElementById('practice-loading');
  loading?.classList.remove('hidden');

  try {
    const response = await fetchWithTimeout('/api/practice/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jobDescription,
        focusAreas: selectedFocusAreas,
        language: selectedLanguage,
        mode,
        requestedCount,
        weakQuestions: practiceModeState.weakQuestionSeeds
      })
    }, 60000);

    const data = await response.json();
    if (!response.ok || !Array.isArray(data.questions) || data.questions.length === 0) {
      throw new Error(data.message || data.error || 'Could not generate practice questions');
    }

    practiceModeState = {
      active: true,
      mode,
      questions: data.questions,
      currentIndex: 0,
      attempts: [],
      weakQuestionSeeds: practiceModeState.weakQuestionSeeds
    };

    document.getElementById('practice-config').classList.add('hidden');
    document.getElementById('practice-session').classList.remove('hidden');
    renderPracticeQuestion();
  } catch (error) {
    console.error('Practice generation failed:', error);
    showNotification(error.message || 'Failed to start practice mode', 'error');
  } finally {
    loading?.classList.add('hidden');
  }
}

function renderPracticeQuestion() {
  const question = practiceModeState.questions[practiceModeState.currentIndex];
  if (!question) {
    finishPracticeSession();
    return;
  }

  document.getElementById('practice-progress').textContent = `Question ${practiceModeState.currentIndex + 1} of ${practiceModeState.questions.length}`;
  document.getElementById('practice-question').textContent = question.question;

  const exampleBlock = document.getElementById('practice-example');
  if (practiceModeState.mode === 'blind') {
    exampleBlock.classList.add('hidden');
  } else {
    exampleBlock.classList.remove('hidden');
    document.getElementById('practice-example-answer').textContent = question.exampleAnswer || 'No example available.';
  }

  const checklist = document.getElementById('practice-checklist');
  checklist.replaceChildren();
  (question.checklist || []).forEach((item) => {
    const li = document.createElement('li');
    li.textContent = item;
    checklist.appendChild(li);
  });

  const pitfalls = document.getElementById('practice-pitfalls');
  pitfalls.replaceChildren();
  (question.pitfalls || []).forEach((item) => {
    const li = document.createElement('li');
    li.textContent = item;
    pitfalls.appendChild(li);
  });

  document.getElementById('practice-answer').value = '';
  document.getElementById('practice-feedback').classList.add('hidden');
}

async function submitPracticeAnswer() {
  const question = practiceModeState.questions[practiceModeState.currentIndex];
  if (!question) {
    return;
  }

  const answer = document.getElementById('practice-answer').value.trim();
  if (!answer) {
    showNotification('Add your answer before scoring.', 'error');
    return;
  }

  const button = document.getElementById('practice-score-btn');
  button.disabled = true;

  try {
    const response = await fetchWithTimeout('/api/practice/score', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: question.question,
        candidateAnswer: answer,
        exampleAnswer: question.exampleAnswer,
        mode: practiceModeState.mode,
        language: selectedLanguage
      })
    }, 60000);

    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.message || data.error || 'Practice scoring failed');
    }

    practiceModeState.attempts.push({
      index: practiceModeState.currentIndex,
      question: question.question,
      answer,
      score: data.score,
      strengths: data.strengths || [],
      improvements: data.improvements || [],
      betterExample: data.betterExample || ''
    });

    const feedback = document.getElementById('practice-feedback');
    feedback.classList.remove('hidden');
    feedback.replaceChildren();

    const scoreLine = document.createElement('p');
    scoreLine.className = 'font-semibold mb-2';
    scoreLine.textContent = `Score: ${Number(data.score) || 0}/10`;

    const strengthsLine = document.createElement('p');
    strengthsLine.className = 'text-sm mb-2';
    strengthsLine.textContent = `Strengths: ${(Array.isArray(data.strengths) ? data.strengths : []).join(' | ') || 'n/a'}`;

    const improvementsLine = document.createElement('p');
    improvementsLine.className = 'text-sm mb-2';
    improvementsLine.textContent = `Improvements: ${(Array.isArray(data.improvements) ? data.improvements : []).join(' | ') || 'n/a'}`;

    const exampleLine = document.createElement('p');
    exampleLine.className = 'text-sm';
    exampleLine.textContent = `Stronger example: ${typeof data.betterExample === 'string' && data.betterExample ? data.betterExample : 'n/a'}`;

    feedback.append(scoreLine, strengthsLine, improvementsLine, exampleLine);

    if (practiceModeState.mode === 'blind') {
      document.getElementById('practice-example').classList.remove('hidden');
      document.getElementById('practice-example-answer').textContent = question.exampleAnswer || 'No example available.';
    }
  } catch (error) {
    showNotification(error.message || 'Could not score practice answer', 'error');
  } finally {
    button.disabled = false;
  }
}

function retryPracticeQuestion() {
  document.getElementById('practice-feedback').classList.add('hidden');
  document.getElementById('practice-answer').focus();
}

function nextPracticeQuestion() {
  practiceModeState.currentIndex += 1;
  if (practiceModeState.currentIndex >= practiceModeState.questions.length) {
    finishPracticeSession();
    return;
  }
  renderPracticeQuestion();
}

function finishPracticeSession() {
  const feedback = document.getElementById('practice-feedback');
  const scores = practiceModeState.attempts.map((attempt) => Number(attempt.score)).filter((score) => Number.isFinite(score));
  const average = scores.length > 0 ? (scores.reduce((sum, value) => sum + value, 0) / scores.length).toFixed(1) : 'n/a';

  feedback.classList.remove('hidden');
  feedback.replaceChildren();

  const title = document.createElement('p');
  title.className = 'font-semibold mb-2';
  title.textContent = 'Practice complete';

  const summary = document.createElement('p');
  summary.className = 'text-sm';
  summary.textContent = `Average score: ${average}/10 across ${practiceModeState.attempts.length} attempts.`;

  feedback.append(title, summary);
  showNotification('Practice session complete.', 'success');
}

async function importJobDescriptionFromUrl() {
  const input = document.getElementById('job-url-input');
  const button = document.getElementById('job-url-fetch-btn');
  const status = document.getElementById('job-url-status');
  const value = input?.value?.trim();
  if (!value) {
    showNotification('Paste a job URL first.', 'error');
    return;
  }

  button.disabled = true;
  status.textContent = 'Fetching and extracting...';

  try {
    const response = await fetchWithTimeout('/api/extract-job-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: value })
    }, 60000);

    const data = await response.json();
    if (!response.ok || !data.extractedText) {
      throw new Error(data.message || data.error || 'Could not extract content from URL');
    }

    const textarea = document.getElementById('job-description');
    textarea.value = data.extractedText;
    updateCharCount('jd-char-count', data.extractedText.length);
    status.textContent = `Extracted ${data.chars} characters from URL.`;
    showNotification('Job description imported from URL.', 'success');
  } catch (error) {
    status.textContent = 'Failed to extract job description from URL.';
    showNotification(error.message || 'URL extraction failed', 'error');
  } finally {
    button.disabled = false;
  }
}

function startNewInterview() {
  // Reset wizard state
  currentStep = 1;
  selectedRole = null;
  detectedRole = null;
  sessionId = null;
  sessionToken = null;
  clientTranscriptLog = [];
  lastAudioSeq = 0;
  recentAudioSignatures.clear();
  stopInterviewTimer();
  activeInterviewConfig = null;
  resetRealtimeSignals();
  clearSessionSnapshot();
  stopSessionSnapshotPersistence();
  lastAIQuestionSummary = '';
  liveCoachTurnBuffer = '';
  if (liveCoachDebounceTimer) {
    clearTimeout(liveCoachDebounceTimer);
    liveCoachDebounceTimer = null;
  }
  avatarState = 'idle';
  updateAvatarState();
  practiceModeState = {
    active: false,
    mode: 'guided',
    questions: [],
    currentIndex: 0,
    attempts: [],
    weakQuestionSeeds: []
  };
  if (liveCoachRequestInFlight && typeof liveCoachRequestInFlight.abort === 'function') {
    liveCoachRequestInFlight.abort();
    liveCoachRequestInFlight = null;
  }
  
  // Reset audio engine
  cleanupAudioEngine();
  
  // Reset API state
  apiState.transcriptCount = 0;
  apiState.transcriptResetTime = Date.now();
  apiState.recentTranscripts.clear();
  apiState.transcriptBuffer = [];
  if (apiState.transcriptBatchTimer) {
    clearTimeout(apiState.transcriptBatchTimer);
    apiState.transcriptBatchTimer = null;
  }
  
  // Reset progress bar
  updateProgressBar(1);
  
  // Reset UI
  navigateTo('home');
  document.getElementById('setup-panel').classList.add('hidden');
  document.getElementById('practice-config')?.classList.remove('hidden');
  document.getElementById('practice-session')?.classList.add('hidden');
  
  // Reset wizard steps
  document.querySelectorAll('.wizard-step').forEach(step => {
    step.classList.remove('active');
  });
  document.getElementById('step-1').classList.add('active');
  
  // Reset role selection
  document.querySelectorAll('.role-card').forEach(card => {
    card.classList.remove('selected');
  });
  document.getElementById('selected-role-preview').classList.add('hidden');
  document.getElementById('btn-step-1').disabled = true;
  
  // Clear inputs
  document.getElementById('job-description').value = '';
  document.getElementById('resume-text').value = '';
  updateCharCount('jd-char-count', 0);
  updateCharCount('resume-char-count', 0);
  
  // Hide detected role
  hideDetectedRole();
  
  // Reset start button
  document.getElementById('start-btn').disabled = false;
  document.getElementById('loading-indicator').classList.add('hidden');

  const difficultySelect = document.getElementById('difficulty-level');
  if (difficultySelect) {
    difficultySelect.value = 'standard';
  }
  selectedDifficulty = 'standard';

  const durationSelect = document.getElementById('target-duration');
  if (durationSelect) {
    durationSelect.value = '30';
  }
  targetDurationMinutes = 30;

  const languageSelect = document.getElementById('interview-language');
  if (languageSelect) {
    languageSelect.value = 'en';
  }
  selectedLanguage = 'en';

  const personaSelect = document.getElementById('interviewer-persona');
  if (personaSelect) {
    personaSelect.value = 'professional';
  }
  selectedPersona = 'professional';

  const sessionModeSelect = document.getElementById('session-mode');
  if (sessionModeSelect) {
    sessionModeSelect.value = 'standard';
  }
  selectedSessionMode = 'standard';

  const livePracticeStyleSelect = document.getElementById('live-practice-style');
  if (livePracticeStyleSelect) {
    livePracticeStyleSelect.value = 'guided';
  }
  selectedLivePracticeStyle = 'guided';
  handleSessionModeChange(sessionModeSelect);
  resetLiveCoachPanel();

  selectedFocusAreas = [];
  document.querySelectorAll('input[type="checkbox"][value]').forEach((checkbox) => {
    if (FOCUS_AREA_OPTIONS.includes(String(checkbox.value).toLowerCase())) {
      checkbox.checked = false;
    }
  });

  updateInterviewMetaUI();
  updateFocusAreaSummary();
  updateReportMeta(0);

  const previewStatus = document.getElementById('preview-status');
  if (previewStatus) {
    previewStatus.textContent = 'Preview not started';
  }
  
  // Reset transcript
  document.getElementById('transcript').innerHTML = `
    <div class="p-6 text-center text-[var(--text-muted)]">
      <p class="text-sm">Conversation will appear here...</p>
    </div>
  `;
  hideTranscriptJumpPill();
  
  // Reset mute button
  isMuted = false;
  const muteBtn = document.getElementById('mute-btn');
  muteBtn.innerHTML = `
    <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z"/>
    </svg>
    <span>Mute</span>
  `;
  muteBtn.classList.remove('border-[#C45B3C]', 'text-[#C45B3C]');
  
  // Reset report
  document.getElementById('report-content').innerHTML = `
    <div class="flex flex-col items-center justify-center py-10">
      <div class="loading-spinner mb-4"></div>
      <p class="text-[var(--text-secondary)]">Analyzing your performance...</p>
    </div>
  `;
  
  window.currentReport = null;
  window.currentReportScore = null;
  document.getElementById('replay-section')?.classList.add('hidden');
  
  // Scroll to top
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function downloadReport() {
  if (!window.currentReport) return;
  
  const blob = new Blob([window.currentReport], { type: 'text/markdown' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `interview-report-${new Date().toISOString().split('T')[0]}.md`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function exportReportPdf() {
  if (!window.currentReport) {
    showNotification('No report available to export.', 'error');
    return;
  }
  window.print();
}

function trapFocusInSetupWizard(event) {
  if (event.key !== 'Tab') {
    return;
  }

  const setupPanel = document.getElementById('setup-panel');
  if (!setupPanel || setupPanel.classList.contains('hidden')) {
    return;
  }

  const activeStep = setupPanel.querySelector('.wizard-step.active');
  if (!activeStep) {
    return;
  }

  const focusable = Array.from(activeStep.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'))
    .filter((el) => !el.hasAttribute('disabled'));

  if (focusable.length === 0) {
    return;
  }

  const first = focusable[0];
  const last = focusable[focusable.length - 1];

  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

// ============================================
// CLEAN CODE: Keyboard Shortcuts
// ============================================

/**
 * Handle keyboard shortcuts for interview controls
 */
document.addEventListener('keydown', (event) => {
  // Ignore if user is typing in an input or textarea
  if (event.target.tagName === 'INPUT' || event.target.tagName === 'TEXTAREA') {
    return;
  }

  // Only work during active interview
  if (!isRecording) {
    return;
  }

  switch (event.key) {
    case 'Escape':
      // ESC to end interview
      event.preventDefault();
      endInterview();
      break;

    case 'm':
    case 'M':
      // M to toggle mute
      event.preventDefault();
      toggleMute();
      break;
  }
});

document.addEventListener('keydown', trapFocusInSetupWizard);

function abandonInterviewSession() {
  if (!sessionId || !sessionToken) {
    return;
  }

  const payload = JSON.stringify({ sessionId, sessionToken });
  const body = new Blob([payload], { type: 'application/json' });
  navigator.sendBeacon('/api/abandon-session', body);
}

// ============================================
// NAVIGATION & VIEW SYSTEM
// ============================================

const VIEW_IDS = ['view-home', 'view-interview', 'view-history', 'view-practice', 'view-report'];
const QUICK_START_KEY = 'quick_start_config_v1';

function navigateTo(view) {
  const targetId = `view-${view}`;
  VIEW_IDS.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle('hidden', id !== targetId);
  });
  // Update nav active state
  document.querySelectorAll('.nav-link').forEach(link => {
    link.classList.toggle('active', link.dataset.view === view);
  });
  // Show/hide nav during interview
  const mainNav = document.getElementById('main-nav');
  const interviewStatus = document.getElementById('interview-status');
  if (view === 'interview') {
    mainNav?.classList.add('hidden');
    interviewStatus?.classList.remove('hidden');
  } else {
    mainNav?.classList.remove('hidden');
    interviewStatus?.classList.add('hidden');
  }

  if (view === 'practice') {
    updatePracticeModeHelp();
    updatePracticeContextNote();
  }

  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function showSetupWizard() {
  const panel = document.getElementById('setup-panel');
  if (panel) {
    panel.classList.remove('hidden');
    updateSetupNavigationHints();
    panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function hideSetupWizard() {
  const panel = document.getElementById('setup-panel');
  if (!panel) {
    return;
  }

  panel.classList.add('hidden');
  goToStep(1);
  navigateTo('home');
}

function saveQuickStartConfig() {
  try {
    const config = {
      role: selectedRole,
      difficulty: selectedDifficulty,
      language: selectedLanguage,
      persona: selectedPersona,
      focusAreas: selectedFocusAreas,
      targetDuration: targetDurationMinutes,
      sessionMode: selectedSessionMode,
      livePracticeStyle: selectedLivePracticeStyle,
      savedAt: Date.now()
    };
    localStorage.setItem(QUICK_START_KEY, JSON.stringify(config));
  } catch (e) {
    // localStorage might be full, non-critical
  }
}

function loadQuickStartConfig() {
  try {
    const raw = localStorage.getItem(QUICK_START_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function quickStart() {
  const config = loadQuickStartConfig();
  if (!config || !config.role) {
    // No previous config — fall back to setup wizard
    showSetupWizard();
    return;
  }
  // Restore config
  selectedRole = config.role;
  selectedDifficulty = config.difficulty || 'standard';
  selectedLanguage = config.language || 'en';
  selectedPersona = config.persona || 'professional';
  selectedFocusAreas = config.focusAreas || [];
  targetDurationMinutes = config.targetDuration || 30;
  selectedSessionMode = config.sessionMode || 'standard';
  selectedLivePracticeStyle = config.livePracticeStyle || 'guided';
  // Show setup wizard at step 2 (JD) so user can paste/confirm JD
  showSetupWizard();
  goToStep(2);
  showNotification(`Restored last config: ${getRoleNameForHistory(selectedRole)} · ${selectedDifficulty}`, 'info');
}

function initHomeDashboard() {
  // Populate Quick Start card meta
  const config = loadQuickStartConfig();
  const quickMeta = document.getElementById('home-quick-meta');
  if (quickMeta && config?.role) {
    const roleName = getRoleNameForHistory(config.role);
    quickMeta.textContent = `Last: ${roleName} · ${config.difficulty || 'standard'}`;
  }

  // Populate History card meta
  const historyMeta = document.getElementById('home-history-meta');
  if (historyMeta) {
    try {
      const history = JSON.parse(localStorage.getItem('interviewHistory') || '[]');
      if (history.length > 0) {
        historyMeta.textContent = `${history.length} report${history.length === 1 ? '' : 's'} saved`;
      }
    } catch { /* ignore */ }
  }
}

function toggleExpandedSignals() {
  const expanded = document.getElementById('expanded-signals');
  const button = document.getElementById('expand-signals-btn');
  if (!expanded || !button) return;
  const isHidden = expanded.classList.toggle('hidden');
  button.querySelector('span').textContent = isHidden ? '▼ View All Details' : '▲ Hide Details';
}

function toggleAdvancedSettings() {
  const settings = document.getElementById('advanced-settings');
  const toggle = document.getElementById('advanced-settings-toggle');
  if (!settings || !toggle) return;
  const isHidden = settings.classList.toggle('hidden');
  toggle.setAttribute('aria-expanded', String(!isHidden));
  toggle.querySelector('span').textContent = isHidden ? 'More Options' : 'Fewer Options';
}

function switchPracticeTab(tabId) {
  // Toggle tab content
  document.getElementById('practice-config')?.parentElement?.classList.toggle('hidden', tabId !== 'text-drills');
  document.getElementById('tab-live-practice')?.classList.toggle('hidden', tabId !== 'live-practice');
  // Toggle tab buttons
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === tabId);
  });

  if (tabId === 'text-drills') {
    updatePracticeContextNote();
    updatePracticeModeHelp();
  }
}

function navigateSetupForLivePractice() {
  showSetupWizard();

  if (!selectedRole) {
    const quickConfig = loadQuickStartConfig();
    const fallbackRole = quickConfig?.role && ROLE_TEMPLATES[quickConfig.role]
      ? quickConfig.role
      : 'frontend-dev';
    selectRole(fallbackRole);
  }

  const modeSelect = document.getElementById('session-mode');
  if (modeSelect) {
    modeSelect.value = 'practice-live';
    handleSessionModeChange(modeSelect);
  }
  // Open advanced settings so user sees the mode selection
  const advSettings = document.getElementById('advanced-settings');
  if (advSettings) advSettings.classList.remove('hidden');
  const toggle = document.getElementById('advanced-settings-toggle');
  if (toggle) toggle.setAttribute('aria-expanded', 'true');

  const jdTextarea = document.getElementById('job-description');
  const jobDescription = (jdTextarea?.value || '').trim();

  if (!jobDescription && jdTextarea) {
    const fallbackRole = selectedRole && ROLE_TEMPLATES[selectedRole]
      ? selectedRole
      : 'frontend-dev';
    const template = ROLE_TEMPLATES[fallbackRole] || ROLE_TEMPLATES['frontend-dev'];
    jdTextarea.value = template.jobDescription;
    updateCharCount('jd-char-count', template.jobDescription.length);
    goToStep(3);
    showNotification('Live Practice is enabled. We prefilled a role-based job description — edit if needed, then start.', 'info');
    return;
  }

  goToStep(3);
  showNotification('Live Practice is enabled. Review settings and start when ready.', 'success');
}

document.addEventListener('DOMContentLoaded', () => {
  setupJobDescriptionUpload();
  updateInterviewMetaUI();
  updateInterviewTimerDisplay();
  updateReportMeta(0);
  updateRealtimeSignalsUI();
  renderInterviewHistory();
  updateAvatarState();
  setupTranscriptEnhancements();
  maybeShowResumeBanner();
  loadLatestReplayIntoPanel();
  initHomeDashboard();

  const difficultySelect = document.getElementById('difficulty-level');
  if (difficultySelect) {
    handleDifficultyChange(difficultySelect);
  }

  const durationSelect = document.getElementById('target-duration');
  if (durationSelect) {
    handleTargetDurationChange(durationSelect);
  }

  const languageSelect = document.getElementById('interview-language');
  if (languageSelect) {
    handleLanguageChange(languageSelect);
  }

  const personaSelect = document.getElementById('interviewer-persona');
  if (personaSelect) {
    handlePersonaChange(personaSelect);
  }

  const sessionModeSelect = document.getElementById('session-mode');
  if (sessionModeSelect) {
    handleSessionModeChange(sessionModeSelect);
  }

  const livePracticeStyleSelect = document.getElementById('live-practice-style');
  if (livePracticeStyleSelect) {
    handleLivePracticeStyleChange(livePracticeStyleSelect);
  }

  const practiceCountSelect = document.getElementById('practice-question-count');
  if (practiceCountSelect) {
    practiceCountSelect.addEventListener('change', updatePracticeContextNote);
  }

  const practiceModeSelect = document.getElementById('practice-mode');
  if (practiceModeSelect) {
    practiceModeSelect.addEventListener('change', () => {
      updatePracticeModeHelp();
      updatePracticeContextNote();
    });
  }

  selectedFocusAreas = Array.from(document.querySelectorAll('input[type="checkbox"][value]'))
    .filter((checkbox) => checkbox.checked)
    .map((checkbox) => String(checkbox.value).toLowerCase())
    .filter((value) => FOCUS_AREA_OPTIONS.includes(value));
  updateFocusAreaSummary();
  updatePracticeModeHelp();
  updatePracticeContextNote();
  updateSetupNavigationHints();
});

window.addEventListener('pagehide', () => {
  if (isRecording) {
    saveSessionSnapshot();
    cleanupLocalInterviewState();
  }
});
