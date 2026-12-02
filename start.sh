#!/bin/zsh
# ShipNest — start server
cd "$(dirname "$0")/server"
echo "Starting ShipNest..."
node index.js
