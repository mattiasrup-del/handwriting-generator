# Bundle src/app.html + engine + libs + fonts into one offline file: Handwriter.html
import base64, re, pathlib
R = pathlib.Path(__file__).parent
html = (R/'src/app.html').read_text()
css = (R/'fonts.css').read_text()
css = re.sub(r"url\(fonts/([^)]+)\)", lambda m: "url(data:font/woff2;base64," + base64.b64encode((R/'fonts'/m.group(1)).read_bytes()).decode() + ")", css)
html = html.replace('<link rel="stylesheet" href="../fonts.css"><!--FONTS-->', '<style>' + css + '</style>')
def inline(tag, path):
    global html
    js = (R/path).read_text().replace('</script', '<\\/script')
    html = re.sub(r'<script src="[^"]+"></script><!--' + tag + '-->', lambda m: '<script>' + js + '</script>', html)
for tag, path in [('LIB1','lib/pdf.worker.min.js'),('LIB2','lib/pdf.min.js'),('LIB3','lib/jspdf.umd.min.js'),('ENGINE','src/engine.js')]: inline(tag, path)
assert '../' not in re.sub(r'<script>.*?</script>', '', html, flags=re.S), 'unbundled reference left'
(R/'Handwriter.html').write_text(html)
print('Handwriter.html', round(len(html)/1e6,2), 'MB')
