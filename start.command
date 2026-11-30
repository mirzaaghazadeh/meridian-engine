#!/bin/bash
# Double-click to run Meridian in your browser (needs Python 3, which macOS has).
cd "$(dirname "$0")"
PORT=8123
(sleep 1; open "http://localhost:$PORT") &
python3 serve.py $PORT
