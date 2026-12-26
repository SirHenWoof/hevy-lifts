#!/bin/zsh
# Saves your Hevy API key in the macOS Keychain. The key is not shown, not written to a file and not sent anywhere now.
print "Paste your Hevy API key, then press Return. Nothing will appear as you paste."
print "macOS asks for it twice."
security add-generic-password -U -s 'Hevy workout site' -a hevy-api-key -l 'Hevy workout site' -w && print "\nSaved. Now open \"Start Site\"." || print "\nNot saved."
print "To remove it later, delete \"Hevy workout site\" in Keychain Access."
