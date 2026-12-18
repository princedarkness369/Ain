import 'dart:io';
import 'dart:typed_data';
import 'package:open_filex/open_filex.dart';
import 'package:path_provider/path_provider.dart';
import 'package:share_plus/share_plus.dart';

class PdfService {
  static Future<File> savePdfBytes(Uint8List bytes, String filename) async {
    final dir = await getTemporaryDirectory();
    final file = File('${dir.path}/$filename');
    await file.writeAsBytes(bytes, flush: true);
    return file;
  }

  static Future<void> openPdfBytes(Uint8List bytes, String filename) async {
    final file = await savePdfBytes(bytes, filename);
    final res = await OpenFilex.open(file.path);
    if (res.type != ResultType.done) {
      await Share.shareXFiles([XFile(file.path)], text: filename);
    }
  }
}
