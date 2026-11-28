#!/bin/bash
S=/private/tmp/claude-501/-Users-wes-circles-app/ddabcdb7-f49d-45f4-b9a5-ec55ce0fc1f5/scratchpad/demo
$S/reset.sh; $S/c.sh "tap:Back" "wait:1" "tap:Home" "wait:0.8" "tap:Home" "wait:1" "tap:Activity" "wait:2" "home" "wait:2.5" >/dev/null
$S/beat.sh A "sb-tap:Workouts, Open the Workouts widget" "wait:2.6" "tapc:Push, Intermediate" "wait:2.2" "tap:Start this workout" "wait:2.2" "at:0.891,0.388" "wait:1.8" "at:0.891,0.474" "wait:3.5"
$S/c.sh "home" "wait:2.5" >/dev/null
$S/beat.sh B "sb-tap:Sleep Sounds, Open the Sleep Sounds widget" "wait:2.6" "tap:Play" "wait:2.6" "tap:Ocean" "wait:3.5"
$S/c.sh "home" "wait:2.5" >/dev/null
$S/beat.sh C "sb-tap:Widgets, Open the Widgets tab" "wait:5"
echo FILMED
