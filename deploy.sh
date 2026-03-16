#!/bin/bash

# Mock Interviewer - Automated GCP Deployment Script
# Created for Gemini Live Agent Challenge

set -e

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Configuration
PROJECT_ID="${GCP_PROJECT_ID:-}"
SERVICE_NAME="${GCP_SERVICE_NAME:-mock-interviewer}"
REGION="${GCP_REGION:-us-central1}"

# Check prerequisites
echo -e "${BLUE}🔍 Checking prerequisites...${NC}"

if ! command -v gcloud &> /dev/null; then
    echo -e "${RED}❌ Error: gcloud CLI not found. Please install Google Cloud SDK.${NC}"
    exit 1
fi

if ! command -v docker &> /dev/null; then
    echo -e "${RED}❌ Error: Docker not found. Please install Docker.${NC}"
    exit 1
fi

if [ -z "$PROJECT_ID" ]; then
    # Try to get from gcloud config
    PROJECT_ID=$(gcloud config get-value project 2>/dev/null)
    if [ -z "$PROJECT_ID" ]; then
        echo -e "${RED}❌ Error: GCP_PROJECT_ID not set and no default project found.${NC}"
        echo "Please set GCP_PROJECT_ID environment variable or configure gcloud default project."
        exit 1
    fi
fi

echo -e "${GREEN}✅ Using GCP Project: $PROJECT_ID${NC}"

# Vertex AI uses Cloud Run service account / ADC, not API keys
echo -e "${BLUE}ℹ️  Using Vertex AI auth via Cloud Run service account.${NC}"

# Enable required APIs
echo -e "${BLUE}🔧 Enabling required Google Cloud APIs...${NC}"
gcloud services enable run.googleapis.com --project=$PROJECT_ID
gcloud services enable artifactregistry.googleapis.com --project=$PROJECT_ID
gcloud services enable cloudbuild.googleapis.com --project=$PROJECT_ID
gcloud services enable aiplatform.googleapis.com --project=$PROJECT_ID

echo -e "${GREEN}✅ APIs enabled${NC}"

# Build Docker image
echo -e "${BLUE}🐳 Building Docker image...${NC}"
IMAGE_NAME="gcr.io/$PROJECT_ID/$SERVICE_NAME"
docker build -t $SERVICE_NAME .
docker tag $SERVICE_NAME $IMAGE_NAME

# Configure Docker to use gcloud credentials
echo -e "${BLUE}🔐 Configuring Docker authentication...${NC}"
gcloud auth configure-docker gcr.io --quiet

# Push to Google Container Registry
echo -e "${BLUE}📤 Pushing image to Google Container Registry...${NC}"
docker push $IMAGE_NAME

echo -e "${GREEN}✅ Image pushed: $IMAGE_NAME${NC}"

# Deploy to Cloud Run
echo -e "${BLUE}🚀 Deploying to Cloud Run...${NC}"
gcloud run deploy $SERVICE_NAME \
    --image $IMAGE_NAME \
    --platform managed \
    --region $REGION \
    --allow-unauthenticated \
    --set-env-vars GOOGLE_GENAI_USE_VERTEXAI=true,GOOGLE_CLOUD_PROJECT=$PROJECT_ID,GOOGLE_CLOUD_LOCATION=$REGION,GOOGLE_GENAI_API_VERSION=v1 \
    --min-instances 0 \
    --max-instances 10 \
    --memory 1Gi \
    --cpu 1 \
    --timeout 3600 \
    --project=$PROJECT_ID

# Get the service URL
SERVICE_URL=$(gcloud run services describe $SERVICE_NAME \
    --region $REGION \
    --format 'value(status.url)' \
    --project=$PROJECT_ID)

echo ""
echo -e "${GREEN}🎉 Deployment successful!${NC}"
echo ""
echo -e "${BLUE}📱 Your Mock Interviewer is live at:${NC}"
echo -e "${GREEN}$SERVICE_URL${NC}"
echo ""
echo -e "${YELLOW}⚠️  Important:${NC}"
echo -e "   - The app requires camera and microphone access"
echo -e "   - First request may take a few seconds (cold start)"
echo -e "   - Make sure you have set up billing for your GCP project"
echo ""
echo -e "${BLUE}📝 To view logs:${NC}"
echo "   gcloud logging tail --service=$SERVICE_NAME --region=$REGION --project=$PROJECT_ID"
echo ""
echo -e "${BLUE}🗑️  To delete the deployment:${NC}"
echo "   gcloud run services delete $SERVICE_NAME --region=$REGION --project=$PROJECT_ID"
echo ""

# Create infrastructure-as-code files
echo -e "${BLUE}📄 Creating infrastructure-as-code files for bonus points...${NC}"

# Create Terraform configuration
mkdir -p terraform
cat > terraform/main.tf << EOF
# Terraform configuration for Mock Interviewer
# Created for Gemini Live Agent Challenge

terraform {
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 5.0"
    }
  }
}

provider "google" {
  project = var.project_id
  region  = var.region
}

# Enable required APIs
resource "google_project_service" "run" {
  service = "run.googleapis.com"
  disable_on_destroy = false
}

resource "google_project_service" "artifact_registry" {
  service = "artifactregistry.googleapis.com"
  disable_on_destroy = false
}

resource "google_project_service" "aiplatform" {
  service = "aiplatform.googleapis.com"
  disable_on_destroy = false
}

# Cloud Run service
resource "google_cloud_run_v2_service" "mock_interviewer" {
  name     = var.service_name
  location = var.region
  ingress  = "INGRESS_TRAFFIC_ALL"

  template {
    containers {
      image = "gcr.io/\${var.project_id}/\${var.service_name}:latest"
      
      env {
        name  = "GOOGLE_GENAI_USE_VERTEXAI"
        value = "true"
      }

      env {
        name  = "GOOGLE_CLOUD_PROJECT"
        value = var.project_id
      }

      env {
        name  = "GOOGLE_CLOUD_LOCATION"
        value = var.region
      }

      env {
        name  = "GOOGLE_GENAI_API_VERSION"
        value = "v1"
      }
      
      resources {
        limits = {
          cpu    = "1"
          memory = "1Gi"
        }
      }
    }
    
    max_instance_count = 10
    min_instance_count = 0
    
    timeout = "3600s"
  }

  depends_on = [
    google_project_service.run,
    google_project_service.artifact_registry,
    google_project_service.aiplatform
  ]
}

# Make the service public
resource "google_cloud_run_v2_service_iam_member" "public" {
  location = google_cloud_run_v2_service.mock_interviewer.location
  name     = google_cloud_run_v2_service.mock_interviewer.name
  role     = "roles/run.invoker"
  member   = "allUsers"
}
EOF

cat > terraform/variables.tf << EOF
variable "project_id" {
  description = "GCP Project ID"
  type        = string
}

variable "region" {
  description = "GCP Region"
  type        = string
  default     = "us-central1"
}

variable "service_name" {
  description = "Cloud Run service name"
  type        = string
  default     = "mock-interviewer"
}

EOF

cat > terraform/outputs.tf << EOF
output "service_url" {
  description = "URL of the deployed Cloud Run service"
  value       = google_cloud_run_v2_service.mock_interviewer.uri
}
EOF

cat > terraform/terraform.tfvars.example << EOF
project_id     = "your-gcp-project-id"
region         = "us-central1"
service_name   = "mock-interviewer"
EOF

# Create GitHub Actions workflow
mkdir -p .github/workflows
cat > .github/workflows/deploy.yml << 'EOF'
name: Deploy to Google Cloud Run

on:
  push:
    branches: [ main ]
  pull_request:
    branches: [ main ]

env:
  PROJECT_ID: \${{ secrets.GCP_PROJECT_ID }}
  SERVICE_NAME: mock-interviewer
  REGION: us-central1

jobs:
  deploy:
    runs-on: ubuntu-latest
    permissions:
      contents: 'read'
      id-token: 'write'

    steps:
    - name: Checkout
      uses: actions/checkout@v4

    - name: Google Auth
      id: auth
      uses: google-github-actions/auth@v2
      with:
        workload_identity_provider: '\${{ secrets.WIF_PROVIDER }}'
        service_account: '\${{ secrets.WIF_SERVICE_ACCOUNT }}'

    - name: Set up Cloud SDK
      uses: google-github-actions/setup-gcloud@v2

    - name: Build and Push Container
      run: |-
        gcloud builds submit --quiet --tag "gcr.io/\${{ env.PROJECT_ID }}/\${{ env.SERVICE_NAME }}:$\{\{ github.sha \}\}"

    - name: Deploy to Cloud Run
      id: deploy
      uses: google-github-actions/deploy-cloudrun@v2
      with:
        service: \${{ env.SERVICE_NAME }}
        region: \${{ env.REGION }}
        image: gcr.io/\${{ env.PROJECT_ID }}/\${{ env.SERVICE_NAME }}:\${{ github.sha }}
        env_vars: GOOGLE_GENAI_USE_VERTEXAI=true,GOOGLE_CLOUD_PROJECT=\${{ secrets.GCP_PROJECT_ID }},GOOGLE_CLOUD_LOCATION=us-central1,GOOGLE_GENAI_API_VERSION=v1

    - name: Show Output
      run: echo "\${{ steps.deploy.outputs.url }}"
EOF

echo -e "${GREEN}✅ Infrastructure-as-code files created in terraform/ directory${NC}"
echo -e "${GREEN}✅ GitHub Actions workflow created in .github/workflows/${NC}"
echo ""
echo -e "${BLUE}🏆 Bonus Points Unlocked:${NC}"
echo -e "   ✅ Automated deployment script (this file!)"
echo -e "   ✅ Infrastructure as Code (Terraform)"
echo -e "   ✅ CI/CD pipeline (GitHub Actions)"
echo ""
echo -e "${GREEN}✨ Setup complete! Your app is ready for the hackathon.${NC}"
