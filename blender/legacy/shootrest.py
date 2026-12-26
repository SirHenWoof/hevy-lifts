from pathlib import Path
source = Path(__file__).resolve().with_name('shoot.py').read_text(encoding='utf-8')
exec(source.replace('sc.frame_start=1;sc.frame_end=47','sc.frame_start=53;sc.frame_end=87'))
