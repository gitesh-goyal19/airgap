#!/usr/bin/env bash
# Build the C++ sandbox image (built ONCE while online, used offline at runtime).
set -euo pipefail

IMAGE="airgap-sandbox-cpp"
DOCKERFILE="deploy/sandbox-cpp.Dockerfile"

echo "Building sandbox C++ image: $IMAGE"
docker build -t "$IMAGE" -f "$DOCKERFILE" .

echo "Done. Image: $IMAGE"
docker images --format "table {{.Repository}}\t{{.Tag}}\t{{.ID}}" | grep "$IMAGE" || true