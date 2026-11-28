#!/bin/bash
# untick whatever was ticked (args: y positions), then discard the session
/private/tmp/claude-501/-Users-wes-circles-app/ddabcdb7-f49d-45f4-b9a5-ec55ce0fc1f5/scratchpad/demo/c.sh "swipe:down" "swipe:down" "swipe:down" "swipe:down" "swipe:down" "wait:1" $(for y in "$@"; do echo "at:0.891,$y"; echo "wait:0.8"; done) "tap:Skip" "swipe:up" "swipe:up" "swipe:up" "swipe:up" "swipe:up" "wait:1" "tap:Discard workout" "wait:1.2" "tap:Discard workout" "wait:2.5" >/dev/null
