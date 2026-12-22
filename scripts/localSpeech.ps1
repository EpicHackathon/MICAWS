# Offline Windows SAPI fixture. No microphone or meeting files.
$ErrorActionPreference = 'Stop'
$folder = New-Item -Path .cache/local-speech -ItemType Directory -Force
$voice = New-Object -ComObject SAPI.SpVoice
$lines = @(
  'Today we agreed to move the launch to Friday. Alex will update the project timeline and send the final budget to the team tomorrow morning.',
  'The budget is five hundred dollars. Sam will check the invoices on Monday.',
  'Could we move the launch to Wednesday instead? That is only a suggestion.',
  'The launch is still planned for Friday. The team has approved the new design.',
  'The training session starts at noon on Tuesday. The room holds thirty people.',
  'Lisa will send the training invitations before lunch on Monday.',
  'Should we order pizza for the training session? No decision was made about food.',
  'The team chose the blue logo. David will email the final logo to the printer on Thursday.'
)
for ($i=0; $i -lt $lines.Count; $i++) {
  $out = New-Object -ComObject SAPI.SpFileStream
  $inputFile = Join-Path $folder.FullName "source-$i.wav"
  $out.Open($inputFile, 3, $false)
  try {
    $voice.AudioOutputStream = $out
    $null = $voice.Speak($lines[$i])
  } finally { $out.Close() }
  ffmpeg -loglevel error -y -i $inputFile -af apad -t 10 -ar 16000 -ac 1 (Join-Path $folder.FullName "$i.wav")
  if ($LASTEXITCODE) { throw 'Audio encoding failed' }
}
