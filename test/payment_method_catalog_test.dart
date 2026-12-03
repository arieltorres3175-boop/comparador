import 'package:flutter_test/flutter_test.dart';
import 'package:comparador/services/promotion_service.dart';

void main() {
  test('payment profile offers wallets even before a promotion is verified', () {
    final ids = supportedPaymentMethods.map((item) => item.id).toSet();

    expect(ids, contains('mercado_pago_dinero_en_cuenta'));
    expect(ids, contains('cuenta_dni'));
    expect(ids, contains('naranja_x_credito'));
    expect(ids, contains('carrefour_credito'));
    expect(ids, contains('modo'));
  });
}
