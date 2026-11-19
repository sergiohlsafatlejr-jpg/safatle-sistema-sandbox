"""Test-only synthetic raster PDFs; no external assets, real contracts or data.
Requires host PIL/reportlab already installed; no project dependency installation.
"""
import io
import os
import sys
from PIL import Image, ImageDraw, ImageFont
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader

out = sys.argv[1]
os.makedirs(out, mode=0o700, exist_ok=True)
font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 34)
bold = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 36)
rows = [
    ('00001234', 'Consulta médica inicial', '123,45'),
    ('00123456', 'Exame de sangue completo', '1.234,56'),
    ('00000007', 'Procedimento ambulatorial', '0,00'),
    ('12340000', 'Avaliação clínica de rotina', '10,05'),
]

def raster(page):
    image = Image.new('L', (1654, 2339), 255)
    d = ImageDraw.Draw(image)
    d.text((100, 110), f'CONTRATO SINTÉTICO - PÁGINA {page}', font=bold, fill=0)
    d.text((100, 200), 'Tabela de procedimentos e valores em reais', font=font, fill=0)
    xs = [100, 400, 1280]
    for x, text in zip(xs, ['Código', 'Descrição', 'Valor R$']):
        d.text((x, 330), text, font=bold, fill=0)
    for i, row in enumerate(rows):
        for x, text in zip(xs, row):
            d.text((x, 435 + i * 105), text, font=font, fill=0)
    d.text((100, 970), 'Referência: 00001234 / 00123456; delimitador |', font=font, fill=0)
    d.text((100, 1075), 'Vigência: 01/01/2026 até 31/12/2026.', font=font, fill=0)
    d.text((100, 1180), 'Pagamento em 30 dias; moeda R$; saldo 0,00.', font=font, fill=0)
    d.text((100, 1285), 'Descrição literal sem correção automática.', font=font, fill=0)
    d.text((100, 1390), f'FIM DA PÁGINA {page} - DOCUMENTO DE TESTE', font=bold, fill=0)
    return image

def pdf(name, blank_last=False, protected=False):
    dest = os.path.join(out, name)
    encrypt = None
    if protected:
        from reportlab.lib.pdfencrypt import StandardEncryption
        encrypt = StandardEncryption('synthetic-only-password', ownerPassword='synthetic-owner', canCopy=0)
    c = canvas.Canvas(dest, pagesize=(595.28, 841.89), pageCompression=1, encrypt=encrypt)
    for page in range(1, 4):
        if not (blank_last and page == 3):
            image = raster(page)
            png = io.BytesIO()
            image.save(png, format='PNG')
            c.drawImage(ImageReader(png), 0, 0, width=595.28, height=841.89)
        c.showPage()
    c.save()
    os.chmod(dest, 0o600)
    print(name, os.path.getsize(dest), 'bytes; 3 pages; raster-only')

pdf('tabela-3-paginas.pdf')
pdf('pagina-ilegivel.pdf', blank_last=True)
pdf('protegido.pdf', protected=True)
