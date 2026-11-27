// ignore_for_file: deprecated_member_use, prefer_const_constructors

import 'dart:async';

import 'package:flutter/material.dart';

import 'api_service.dart';
import 'models.dart';
import 'prd_auth_api.dart';
import 'prd_auth_page.dart';

const kPrimary = Color(0xFFFF5E32);
const kPrimaryDark = Color(0xFFE64B24);
const kPrimaryLight = Color(0xFFFFF0EB);
const kBg = Color(0xFFFAFAF9);
const kSurfaceAlt = Color(0xFFFBFBFA);
const kText = Color(0xFF1C1917);
const kSecondary = Color(0xFF57534E);
const kMuted = Color(0xFFA8A29E);
const kBorder = Color(0xFFE7E5E4);
const kSuccess = Color(0xFF2FA96B);
const kWarning = Color(0xFFD98E2B);
const kError = Color(0xFFD6483F);
const kInfo = Color(0xFF3B7FD9);
const kBusy = Color(0xFFB85C9E);

class SukoonApp extends StatefulWidget {
  const SukoonApp({super.key, this.apiUrl = prdApiUrl});

  final String apiUrl;

  static const prdApiUrl = String.fromEnvironment(
    'SUKOON_API_URL',
    defaultValue: 'https://sukoon-6fnt.onrender.com',
  );

  @override
  State<SukoonApp> createState() => _SukoonAppState();
}

class _SukoonAppState extends State<SukoonApp> {
  String get prdApiUrl => widget.apiUrl;
  late Color _accent = prdApiUrl.isEmpty ? kPrimary : const Color(0xFF2D6A63);
  Timer? _appearanceTimer;
  bool _fetching = false;

  @override
  void initState() {
    super.initState();
    if (prdApiUrl.isNotEmpty) {
      unawaited(_refreshAppearance());
      _appearanceTimer = Timer.periodic(const Duration(seconds: 8), (_) => unawaited(_refreshAppearance()));
    }
  }

  Future<void> _refreshAppearance() async {
    if (_fetching) return;
    _fetching = true;
    try {
      final settings = await PrdAuthApi(prdApiUrl).request('GET', '/platform/appearance');
      final color = settings['accentColor'];
      if (color is String && RegExp(r'^#[0-9A-Fa-f]{6}$').hasMatch(color)) {
        final next = Color(0xFF000000 | int.parse(color.substring(1), radix: 16));
        if (mounted && next != _accent) setState(() => _accent = next);
      }
    } on AuthApiError {
      // Keep the last successful appearance while the server is unavailable.
    } finally { _fetching = false; }
  }

  @override
  void dispose() {
    _appearanceTimer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final onAccent = _accent.computeLuminance() > .179 ? Colors.black : Colors.white;
    final apiMode = prdApiUrl != '';
    final background = apiMode ? const Color(0xFFF5F6F4) : kBg;
    final text = apiMode ? const Color(0xFF1B2422) : kText;
    final secondary = apiMode ? const Color(0xFF5C6B67) : kSecondary;
    final border = apiMode ? const Color(0xFFE4E8E5) : kBorder;
    return MaterialApp(
      title: 'Sukoon',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        useMaterial3: true,
        scaffoldBackgroundColor: background,
        colorScheme: ColorScheme.fromSeed(seedColor: _accent).copyWith(
          primary: _accent,
          onPrimary: onAccent,
          surface: Colors.white,
          onSurface: text,
          onSurfaceVariant: secondary,
        ),
        cardTheme: apiMode ? CardThemeData(
          color: Colors.white,
          elevation: 0,
          margin: const EdgeInsets.symmetric(vertical: 4),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(14),
            side: BorderSide(color: border),
          ),
        ) : null,
        navigationBarTheme: apiMode ? NavigationBarThemeData(
          backgroundColor: Colors.white,
          indicatorColor: _accent.withAlpha(34),
          elevation: 0,
        ) : null,
        appBarTheme: AppBarTheme(
          elevation: 0,
          backgroundColor: background,
          foregroundColor: text,
          titleTextStyle: TextStyle(color: text, fontSize: 17, fontWeight: FontWeight.w800),
        ),
        snackBarTheme: SnackBarThemeData(
          behavior: SnackBarBehavior.floating,
          backgroundColor: kText,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(999)),
        ),
        inputDecorationTheme: InputDecorationTheme(
          filled: true,
          fillColor: Colors.white,
          contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
          border: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: border, width: 1.4)),
          enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: border, width: 1.4)),
          focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: _accent, width: 1.6)),
          labelStyle: TextStyle(color: secondary, fontWeight: FontWeight.w600),
        ),
        elevatedButtonTheme: ElevatedButtonThemeData(
          style: ElevatedButton.styleFrom(
            backgroundColor: _accent,
            foregroundColor: onAccent,
            minimumSize: const Size.fromHeight(52),
            elevation: 0,
            textStyle: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w800),
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
          ),
        ),
        outlinedButtonTheme: OutlinedButtonThemeData(
          style: OutlinedButton.styleFrom(
            foregroundColor: kText,
            minimumSize: const Size.fromHeight(52),
            side: const BorderSide(color: Color(0xFFD6D3D1), width: 1.4),
            textStyle: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w800),
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
          ),
        ),
      ),
      home: prdApiUrl.isEmpty
          ? const WelcomePage()
          : PrdAuthPage(api: PrdAuthApi(prdApiUrl)),
    );
  }
}

class SessionState extends ChangeNotifier {
  int userId = 1;
  String userName = 'Rhea';
  String role = 'seeker';
  int userTab = 0;
  int listenerTab = 0;
  bool listenerOnline = true;
  int wallet = 500;

  void login(Map<String, dynamic> user) {
    userId = user['id'] as int? ?? 1;
    final first = user['first_name']?.toString() ?? '';
    final last = user['last_name']?.toString() ?? '';
    final full = '$first $last'.trim();
    userName = full.isEmpty ? user['username']?.toString() ?? 'Rhea' : full;
    role = user['role']?.toString() ?? 'seeker';
    notifyListeners();
  }

  void setRole(String value) {
    role = value;
    notifyListeners();
  }

  void setUserTab(int index) {
    userTab = index;
    notifyListeners();
  }

  void setListenerTab(int index) {
    listenerTab = index;
    notifyListeners();
  }

  void setListenerOnline(bool online) {
    listenerOnline = online;
    notifyListeners();
  }

  void addMoney(int amount) {
    wallet += amount;
    notifyListeners();
  }

  void spend(int amount) {
    wallet = (wallet - amount).clamp(0, 999999).toInt();
    notifyListeners();
  }
}

final appState = SessionState();

class DemoListener {
  final int id;
  final String name;
  final String initials;
  final String bio;
  final List<String> languages;
  final List<String> topics;
  final String availability;
  final double rating;
  final int reviews;
  final int price;
  final bool verified;

  const DemoListener({
    required this.id,
    required this.name,
    required this.initials,
    required this.bio,
    required this.languages,
    required this.topics,
    required this.availability,
    required this.rating,
    required this.reviews,
    required this.price,
    this.verified = true,
  });

  factory DemoListener.fromUser(UserModel user) {
    final name = '${user.firstName} ${user.lastName}'.trim().isEmpty ? user.username : '${user.firstName} ${user.lastName}'.trim();
    return DemoListener(
      id: user.id,
      name: name,
      initials: listenerInitials(name),
      bio: user.bio.isEmpty ? 'I enjoy calm, judgement-free conversations and helping people feel heard.' : user.bio,
      languages: const ['Hindi', 'English'],
      topics: const ['Friendship', 'Career', 'General conversation'],
      availability: user.availability == 'available' ? 'online' : 'busy',
      rating: 4.8,
      reviews: 120,
      price: 10,
      verified: user.isVerified,
    );
  }
}

const demoListeners = [
  DemoListener(id: 2, name: 'Rahul Mehta', initials: 'RM', bio: 'I enjoy listening and having meaningful, judgement-free conversations. Here to help you feel heard.', languages: ['Hindi', 'English'], topics: ['Friendship', 'Career', 'General conversation'], availability: 'online', rating: 4.9, reviews: 245, price: 10),
  DemoListener(id: 3, name: 'Sana Sheikh', initials: 'SS', bio: 'Patient listener for studies, loneliness, and everyday life conversations.', languages: ['English', 'Urdu'], topics: ['Studies', 'Loneliness', 'Family'], availability: 'busy', rating: 4.8, reviews: 178, price: 12),
  DemoListener(id: 4, name: 'Priya Kulkarni', initials: 'PK', bio: 'Warm conversations in Marathi, Hindi, and English.', languages: ['Marathi', 'Hindi', 'English'], topics: ['Career', 'Family', 'Life experiences'], availability: 'online', rating: 4.9, reviews: 410, price: 15),
  DemoListener(id: 5, name: 'Karan Oberoi', initials: 'KO', bio: 'Friendly listener for casual conversations and career stress.', languages: ['Hindi', 'Punjabi'], topics: ['Career', 'General chat'], availability: 'offline', rating: 4.7, reviews: 96, price: 8),
];

String listenerInitials(String name) {
  final parts = name.trim().split(RegExp(r'\s+')).where((p) => p.isNotEmpty).toList();
  if (parts.isEmpty) return 'S';
  return parts.take(2).map((p) => p[0].toUpperCase()).join();
}

void toast(BuildContext context, String message) {
  ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
}

void go(BuildContext context, Widget page) {
  Navigator.of(context).push(MaterialPageRoute(builder: (_) => page));
}

void replace(BuildContext context, Widget page) {
  Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => page));
}

class AppScaffold extends StatelessWidget {
  final String? title;
  final Widget child;
  final bool back;
  final EdgeInsets padding;

  const AppScaffold({super.key, this.title, required this.child, this.back = false, this.padding = const EdgeInsets.all(20)});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: title == null
          ? null
          : AppBar(
              title: Text(title!),
              leading: back ? IconButton(icon: const Icon(Icons.arrow_back_ios_new_rounded, size: 18), onPressed: () => Navigator.pop(context)) : null,
            ),
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 430),
            child: Padding(padding: padding, child: child),
          ),
        ),
      ),
    );
  }
}

class BrandMark extends StatelessWidget {
  final double size;
  const BrandMark({super.key, this.size = 96});

  @override
  Widget build(BuildContext context) {
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        gradient: const LinearGradient(colors: [Color(0xFFFB923C), kPrimary], begin: Alignment.topLeft, end: Alignment.bottomRight),
        borderRadius: BorderRadius.circular(size * .29),
        boxShadow: const [BoxShadow(color: Color(0x33FF5E32), blurRadius: 18, offset: Offset(0, 10))],
      ),
      child: Icon(Icons.headset_mic_rounded, color: Colors.white, size: size * .44),
    );
  }
}

class AppCard extends StatelessWidget {
  final Widget child;
  final EdgeInsets padding;
  final VoidCallback? onTap;
  final Color color;

  const AppCard({super.key, required this.child, this.padding = const EdgeInsets.all(16), this.onTap, this.color = Colors.white});

  @override
  Widget build(BuildContext context) {
    final card = Container(
      width: double.infinity,
      padding: padding,
      decoration: BoxDecoration(
        color: color,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: kBorder),
        boxShadow: const [BoxShadow(color: Color(0x0D1C1917), blurRadius: 2, offset: Offset(0, 1))],
      ),
      child: child,
    );
    if (onTap == null) return card;
    return InkWell(borderRadius: BorderRadius.circular(18), onTap: onTap, child: card);
  }
}

class WalletCard extends StatelessWidget {
  final String label;
  final String amount;
  final Widget? action;

  const WalletCard({super.key, required this.label, required this.amount, this.action});

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        gradient: const LinearGradient(colors: [kPrimary, kPrimaryDark], begin: Alignment.topLeft, end: Alignment.bottomRight),
        borderRadius: BorderRadius.circular(22),
        boxShadow: const [BoxShadow(color: Color(0x29FF5E32), blurRadius: 20, offset: Offset(0, 12))],
      ),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Flexible(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(label, style: const TextStyle(color: Color(0xFFFFD7AA), fontSize: 12)),
                const SizedBox(height: 4),
                Text(amount, style: const TextStyle(color: Colors.white, fontSize: 29, fontWeight: FontWeight.w900)),
              ],
            ),
          ),
          action ?? const Icon(Icons.account_balance_wallet_rounded, color: Colors.white, size: 30),
        ],
      ),
    );
  }
}

class AvatarCircle extends StatelessWidget {
  final String text;
  final double size;
  final Color bg;

  const AvatarCircle(this.text, {super.key, this.size = 56, this.bg = kPrimaryLight});

  @override
  Widget build(BuildContext context) {
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(color: bg, shape: BoxShape.circle),
      child: Center(child: Text(text, style: TextStyle(color: kPrimaryDark, fontWeight: FontWeight.w900, fontSize: size * .34))),
    );
  }
}

class Badge extends StatelessWidget {
  final String label;
  final Color color;
  final IconData? icon;

  const Badge(this.label, {super.key, this.color = kPrimaryDark, this.icon});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      decoration: BoxDecoration(color: color.withOpacity(.1), borderRadius: BorderRadius.circular(999)),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[Icon(icon, size: 13, color: color), const SizedBox(width: 5)],
          Text(label, style: TextStyle(color: color, fontSize: 12, fontWeight: FontWeight.w800)),
        ],
      ),
    );
  }
}

class ChipPill extends StatelessWidget {
  final String label;
  final bool active;
  final VoidCallback? onTap;
  final IconData? icon;

  const ChipPill(this.label, {super.key, this.active = false, this.onTap, this.icon});

  @override
  Widget build(BuildContext context) {
    return InkWell(
      borderRadius: BorderRadius.circular(999),
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 9),
        decoration: BoxDecoration(color: active ? kPrimary : Colors.white, borderRadius: BorderRadius.circular(999), border: Border.all(color: active ? kPrimary : kBorder, width: 1.3)),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (icon != null) ...[Icon(icon, size: 14, color: active ? Colors.white : kSecondary), const SizedBox(width: 6)],
            Text(label, style: TextStyle(color: active ? Colors.white : kSecondary, fontSize: 13, fontWeight: FontWeight.w800)),
          ],
        ),
      ),
    );
  }
}

class SectionTitle extends StatelessWidget {
  final String title;
  final String? action;
  final VoidCallback? onAction;

  const SectionTitle(this.title, {super.key, this.action, this.onAction});

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(top: 24, bottom: 12),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(title, style: const TextStyle(fontSize: 16.5, fontWeight: FontWeight.w900)),
          if (action != null) TextButton(onPressed: onAction, child: Text(action!, style: const TextStyle(color: kPrimaryDark, fontWeight: FontWeight.w800))),
        ],
      ),
    );
  }
}

class RatingStars extends StatelessWidget {
  final double rating;
  final int? reviews;
  final double size;

  const RatingStars(this.rating, {super.key, this.reviews, this.size = 16});

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        ...List.generate(5, (index) => Icon(index < rating.round() ? Icons.star_rounded : Icons.star_border_rounded, color: kPrimary, size: size)),
        const SizedBox(width: 4),
        Text(rating.toStringAsFixed(1), style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w900)),
        if (reviews != null) Text(' ($reviews reviews)', style: const TextStyle(fontSize: 12, color: kMuted)),
      ],
    );
  }
}

class WelcomePage extends StatelessWidget {
  const WelcomePage({super.key});

  @override
  Widget build(BuildContext context) {
    return AppScaffold(
      padding: const EdgeInsets.all(24),
      child: ListView(
        children: [
          const SizedBox(height: 54),
          const Center(child: BrandMark()),
          const SizedBox(height: 28),
          const Text('Talk. Listen.\nFeel Heard.', textAlign: TextAlign.center, style: TextStyle(fontSize: 28, height: 1.2, fontWeight: FontWeight.w900)),
          const SizedBox(height: 12),
          const Text('Connect with a caring, verified listener whenever you need someone in your corner.', textAlign: TextAlign.center, style: TextStyle(fontSize: 15, color: kSecondary, height: 1.5)),
          const SizedBox(height: 22),
          const Wrap(alignment: WrapAlignment.center, spacing: 8, runSpacing: 8, children: [Badge('Verified listeners', icon: Icons.shield_outlined), Badge('Calls recorded for safety', color: kSecondary, icon: Icons.lock_outline)]),
          const SizedBox(height: 88),
          ElevatedButton.icon(onPressed: () => go(context, const RoleSelectionPage()), icon: const Icon(Icons.arrow_forward_rounded, size: 18), label: const Text('Sign up')),
          const SizedBox(height: 10),
          OutlinedButton(onPressed: () => go(context, const LoginPage()), child: const Text('Log in')),
          const SizedBox(height: 14),
          const Text('By continuing you agree to our Terms & Privacy Policy', textAlign: TextAlign.center, style: TextStyle(fontSize: 12, color: kMuted)),
          const SizedBox(height: 10),
          const Row(mainAxisAlignment: MainAxisAlignment.center, children: [Icon(Icons.shield_outlined, size: 15, color: kPrimary), SizedBox(width: 6), Flexible(child: Text('Sukoon is a peer-listening service, not clinical therapy', textAlign: TextAlign.center, style: TextStyle(fontSize: 11.5, color: kMuted)))]),
        ],
      ),
    );
  }
}

class LoginPage extends StatefulWidget {
  const LoginPage({super.key});

  @override
  State<LoginPage> createState() => _LoginPageState();
}

class _LoginPageState extends State<LoginPage> {
  final username = TextEditingController(text: 'demo_user');
  final password = TextEditingController(text: 'demo123');
  bool loading = false;

  @override
  void dispose() {
    username.dispose();
    password.dispose();
    super.dispose();
  }

  Future<void> _login() async {
    if (username.text.trim().isEmpty || password.text.trim().isEmpty) {
      toast(context, 'Username and password are required.');
      return;
    }
    setState(() => loading = true);
    try {
      final result = await ApiService.loginUser(username: username.text.trim(), password: password.text.trim()).timeout(const Duration(seconds: 2));
      if (!mounted) return;
      if (result['success'] == true) {
        appState.login(result['data']['user'] as Map<String, dynamic>);
        replace(context, const RoleSelectionPage(fromLogin: true));
      } else {
        toast(context, result['message']?.toString() ?? 'Login failed');
      }
    } catch (_) {
      if (!mounted) return;
      toast(context, 'Backend not reachable. Continuing with demo data.');
      replace(context, const RoleSelectionPage(fromLogin: true));
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return AppScaffold(
      title: 'Log in',
      back: true,
      child: SingleChildScrollView(
        child: Column(
          children: [
            const BrandMark(size: 84),
            const SizedBox(height: 18),
            const Text('Welcome back', style: TextStyle(fontSize: 26, fontWeight: FontWeight.w900)),
            const SizedBox(height: 8),
            const Text('Sign in to continue your Sukoon experience.', textAlign: TextAlign.center, style: TextStyle(fontSize: 14.5, color: kSecondary)),
            const SizedBox(height: 26),
            TextField(controller: username, decoration: const InputDecoration(labelText: 'Username')),
            const SizedBox(height: 14),
            TextField(controller: password, obscureText: true, decoration: const InputDecoration(labelText: 'Password')),
            Align(alignment: Alignment.centerRight, child: TextButton(onPressed: () => toast(context, 'Password reset is not enabled yet.'), child: const Text('Forgot password?'))),
            const SizedBox(height: 6),
            ElevatedButton(onPressed: loading ? null : _login, child: loading ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white)) : const Text('Log in')),
            const SizedBox(height: 10),
            OutlinedButton(onPressed: () => go(context, const RoleSelectionPage()), child: const Text('Create account')),
          ],
        ),
      ),
    );
  }
}

class RoleSelectionPage extends StatelessWidget {
  final bool fromLogin;
  const RoleSelectionPage({super.key, this.fromLogin = false});

  @override
  Widget build(BuildContext context) {
    return AppScaffold(
      title: 'Get started',
      back: !fromLogin,
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          const Text('How would you like to use the app?', style: TextStyle(fontSize: 15, color: kSecondary)),
          const SizedBox(height: 24),
          RoleCard(label: "I'm a User", sublabel: 'Find someone to talk to', icon: Icons.person_outline_rounded, onTap: () {
            appState.setRole('seeker');
            fromLogin ? replace(context, const UserShell()) : go(context, const UserSignupPage());
          }),
          const SizedBox(height: 14),
          RoleCard(label: "I'm a Listener", sublabel: 'Listen and earn by helping people feel heard', icon: Icons.headset_mic_outlined, onTap: () {
            appState.setRole('listener');
            fromLogin ? replace(context, const ListenerShell()) : go(context, const ListenerSignupPage());
          }),
          const SizedBox(height: 22),
          const AppCard(color: Color(0xFFFFF7ED), child: Row(children: [Icon(Icons.info_outline_rounded, color: kPrimaryDark, size: 18), SizedBox(width: 10), Expanded(child: Text('Listeners go through ID and bank verification before they can accept paid calls.', style: TextStyle(color: kSecondary, fontSize: 13, height: 1.4)))])),
        ],
      ),
    );
  }
}

class RoleCard extends StatelessWidget {
  final String label;
  final String sublabel;
  final IconData icon;
  final VoidCallback onTap;

  const RoleCard({super.key, required this.label, required this.sublabel, required this.icon, required this.onTap});

  @override
  Widget build(BuildContext context) {
    return AppCard(
      onTap: onTap,
      child: Row(
        children: [
          Container(width: 52, height: 52, decoration: BoxDecoration(color: kPrimaryLight, borderRadius: BorderRadius.circular(14)), child: Icon(icon, color: kPrimaryDark, size: 26)),
          const SizedBox(width: 14),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(label, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w900)), const SizedBox(height: 3), Text(sublabel, style: const TextStyle(fontSize: 13, color: kSecondary))])),
          const Icon(Icons.chevron_right_rounded, color: kSecondary),
        ],
      ),
    );
  }
}

class UserSignupPage extends StatelessWidget {
  const UserSignupPage({super.key});

  @override
  Widget build(BuildContext context) {
    return AppScaffold(
      title: 'Create your account',
      back: true,
      child: ListView(
        children: [
          const Text('Step 1 of 3', style: TextStyle(fontWeight: FontWeight.w800, color: kSecondary)),
          const SizedBox(height: 18),
          const Center(child: AvatarCircle('RS', size: 84)),
          const SizedBox(height: 20),
          const TextField(decoration: InputDecoration(labelText: 'Full name')),
          const SizedBox(height: 12),
          const TextField(decoration: InputDecoration(labelText: 'Email address')),
          const SizedBox(height: 12),
          const TextField(decoration: InputDecoration(labelText: 'Mobile number')),
          const SizedBox(height: 12),
          const Row(children: [Expanded(child: TextField(decoration: InputDecoration(labelText: 'Date of birth'))), SizedBox(width: 12), Expanded(child: TextField(decoration: InputDecoration(labelText: 'Gender')))]),
          const SizedBox(height: 20),
          ElevatedButton(onPressed: () => go(context, OtpPage(next: const PasswordPage(role: 'seeker'))), child: const Text('Continue')),
        ],
      ),
    );
  }
}

class ListenerSignupPage extends StatelessWidget {
  const ListenerSignupPage({super.key});

  @override
  Widget build(BuildContext context) {
    return AppScaffold(
      title: 'Personal information',
      back: true,
      child: ListView(
        children: [
          const Text('Step 1 of 5', style: TextStyle(fontWeight: FontWeight.w800, color: kSecondary)),
          const SizedBox(height: 18),
          const Center(child: AvatarCircle('MN', size: 84)),
          const SizedBox(height: 20),
          const TextField(decoration: InputDecoration(labelText: 'Full name')),
          const SizedBox(height: 12),
          const TextField(decoration: InputDecoration(labelText: 'Email address')),
          const SizedBox(height: 12),
          const TextField(decoration: InputDecoration(labelText: 'Mobile number')),
          const SectionTitle('Your listener profile'),
          const Text('Languages you speak', style: TextStyle(fontWeight: FontWeight.w800)),
          const SizedBox(height: 10),
          const Wrap(spacing: 8, runSpacing: 8, children: [ChipPill('Hindi', active: true), ChipPill('English', active: true), ChipPill('Tamil'), ChipPill('+ Add')]),
          const SizedBox(height: 16),
          const TextField(maxLines: 4, decoration: InputDecoration(labelText: 'About me')),
          const SizedBox(height: 14),
          const Wrap(spacing: 8, runSpacing: 8, children: [ChipPill('Friendship', active: true), ChipPill('Career', active: true), ChipPill('Studies', active: true), ChipPill('Family'), ChipPill('Loneliness')]),
          const SizedBox(height: 16),
          const TextField(keyboardType: TextInputType.number, decoration: InputDecoration(labelText: 'Price per minute', prefixText: 'Rs ')),
          const SizedBox(height: 20),
          ElevatedButton(onPressed: () => go(context, OtpPage(next: const PasswordPage(role: 'listener'))), child: const Text('Continue')),
        ],
      ),
    );
  }
}

class OtpPage extends StatelessWidget {
  final Widget next;
  const OtpPage({super.key, required this.next});

  @override
  Widget build(BuildContext context) {
    return AppScaffold(
      title: 'Verify your number',
      back: true,
      child: Column(
        children: [
          const SizedBox(height: 30),
          const Icon(Icons.phone_iphone_rounded, color: kPrimary, size: 50),
          const SizedBox(height: 18),
          const Text('Enter the 6-digit code sent to your phone', textAlign: TextAlign.center, style: TextStyle(color: kSecondary, height: 1.4)),
          const SizedBox(height: 26),
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: List.generate(6, (index) => SizedBox(width: 48, child: TextField(textAlign: TextAlign.center, maxLength: 1, keyboardType: TextInputType.number, decoration: const InputDecoration(counterText: '')))),
          ),
          const SizedBox(height: 18),
          const Text('Did not receive the code? Resend in 00:28', style: TextStyle(color: kSecondary, fontSize: 13)),
          const SizedBox(height: 26),
          ElevatedButton(onPressed: () => go(context, next), child: const Text('Verify')),
        ],
      ),
    );
  }
}

class PasswordPage extends StatelessWidget {
  final String role;
  const PasswordPage({super.key, required this.role});

  @override
  Widget build(BuildContext context) {
    return AppScaffold(
      title: 'Secure your account',
      back: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(role == 'listener' ? 'Step 4 of 5' : 'Step 3 of 3', style: const TextStyle(fontWeight: FontWeight.w800, color: kSecondary)),
          const SizedBox(height: 18),
          const TextField(obscureText: true, decoration: InputDecoration(labelText: 'Password')),
          const SizedBox(height: 8),
          Row(children: List.generate(4, (i) => Expanded(child: Container(height: 5, margin: EdgeInsets.only(right: i == 3 ? 0 : 5), decoration: BoxDecoration(color: i < 3 ? kSuccess : kBorder, borderRadius: BorderRadius.circular(3)))))),
          const SizedBox(height: 8),
          const Text('Strong - 8+ characters with a number and symbol', style: TextStyle(color: kMuted, fontSize: 12)),
          const SizedBox(height: 16),
          const TextField(obscureText: true, decoration: InputDecoration(labelText: 'Confirm password')),
          const SizedBox(height: 22),
          ElevatedButton(onPressed: () => role == 'listener' ? go(context, const CommissionPage()) : replace(context, const SignupSuccessPage()), child: const Text('Continue')),
        ],
      ),
    );
  }
}

class SignupSuccessPage extends StatelessWidget {
  const SignupSuccessPage({super.key});

  @override
  Widget build(BuildContext context) {
    return AppScaffold(child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [const Icon(Icons.check_circle_rounded, color: kSuccess, size: 86), const SizedBox(height: 18), const Text('Account created', style: TextStyle(fontSize: 24, fontWeight: FontWeight.w900)), const SizedBox(height: 8), const Text('Welcome to Sukoon. Someone is always ready to listen when you need it.', textAlign: TextAlign.center, style: TextStyle(color: kSecondary, height: 1.4)), const SizedBox(height: 24), ElevatedButton(onPressed: () => replace(context, const UserShell()), child: const Text('Go to home'))]));
  }
}

class CommissionPage extends StatelessWidget {
  const CommissionPage({super.key});

  @override
  Widget build(BuildContext context) {
    return AppScaffold(
      title: 'Platform commission',
      back: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text('Step 5 of 5', style: TextStyle(fontWeight: FontWeight.w800, color: kSecondary)),
          const SizedBox(height: 18),
          const AppCard(color: kSurfaceAlt, child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Row(children: [Icon(Icons.percent_rounded, color: kPrimaryDark), SizedBox(width: 8), Text('How you get paid', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w900))]), SizedBox(height: 12), Text('Sukoon charges a commission on every completed call. The rest is yours, paid out on request.', style: TextStyle(color: kSecondary, height: 1.45)), Divider(height: 24), MoneyRow('Listener earning', 'Rs 100'), MoneyRow('Platform commission (20%)', '- Rs 20', color: kError), Divider(height: 24), MoneyRow('Your earning', 'Rs 80', big: true, color: kPrimaryDark)])),
          const SizedBox(height: 16),
          const Row(crossAxisAlignment: CrossAxisAlignment.start, children: [Checkbox(value: true, onChanged: null), Expanded(child: Text('I agree to the platform commission structure and Listener Terms.', style: TextStyle(color: kSecondary, height: 1.4)))]),
          const SizedBox(height: 16),
          ElevatedButton(onPressed: () => go(context, const KycPage()), child: const Text('Continue to KYC')),
        ],
      ),
    );
  }
}

class KycPage extends StatelessWidget {
  const KycPage({super.key});

  @override
  Widget build(BuildContext context) {
    return AppScaffold(
      title: 'Verify your identity',
      back: true,
      child: ListView(
        children: [
          const Text('Complete verification to start accepting paid calls.', style: TextStyle(color: kSecondary)),
          const SectionTitle('Identity verification'),
          DocRow('Government ID (Aadhaar)'),
          const SizedBox(height: 10),
          DocRow('PAN card'),
          const SectionTitle('Bank details'),
          const TextField(decoration: InputDecoration(labelText: 'Account holder name')),
          const SizedBox(height: 12),
          const TextField(decoration: InputDecoration(labelText: 'Bank account number')),
          const SizedBox(height: 12),
          const TextField(decoration: InputDecoration(labelText: 'IFSC code')),
          const SizedBox(height: 16),
          const AppCard(color: Color(0xFFFFF7ED), child: Row(children: [Icon(Icons.lock_outline, color: kPrimaryDark), SizedBox(width: 10), Expanded(child: Text('Your documents are encrypted and only used for verification.', style: TextStyle(color: kSecondary)))])),
          const SizedBox(height: 18),
          ElevatedButton(onPressed: () => replace(context, const KycStatusPage()), child: const Text('Submit for review')),
        ],
      ),
    );
  }
}

class DocRow extends StatelessWidget {
  final String label;
  const DocRow(this.label, {super.key});

  @override
  Widget build(BuildContext context) {
    return AppCard(color: kSurfaceAlt, child: Column(children: [Row(children: [const Icon(Icons.file_upload_outlined, color: kSecondary), const SizedBox(width: 8), Expanded(child: Text(label, style: const TextStyle(fontWeight: FontWeight.w800))), const Badge('Not submitted', color: kSecondary)]), const SizedBox(height: 12), OutlinedButton.icon(onPressed: () => toast(context, 'Document upload selected'), icon: const Icon(Icons.upload_rounded, size: 16), label: const Text('Upload'))]));
  }
}

class KycStatusPage extends StatelessWidget {
  const KycStatusPage({super.key});

  @override
  Widget build(BuildContext context) {
    return AppScaffold(child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [const Icon(Icons.schedule_rounded, color: kWarning, size: 82), const SizedBox(height: 18), const Text('Your verification is under review', textAlign: TextAlign.center, style: TextStyle(fontSize: 24, fontWeight: FontWeight.w900)), const SizedBox(height: 8), const Text('This usually takes less than 24 hours. You will be notified when your account is approved.', textAlign: TextAlign.center, style: TextStyle(color: kSecondary, height: 1.4)), const SizedBox(height: 22), const AppCard(child: Column(children: [MoneyRow('Identity documents', 'Under review', color: kWarning), Divider(), MoneyRow('Bank details', 'Under review', color: kWarning)])), const SizedBox(height: 24), OutlinedButton(onPressed: () => replace(context, const ListenerShell()), child: const Text('Go to dashboard'))]));
  }
}

class UserShell extends StatefulWidget {
  const UserShell({super.key});

  @override
  State<UserShell> createState() => _UserShellState();
}

class _UserShellState extends State<UserShell> {
  @override
  void initState() {
    super.initState();
    appState.addListener(_refresh);
  }

  @override
  void dispose() {
    appState.removeListener(_refresh);
    super.dispose();
  }

  void _refresh() => setState(() {});

  @override
  Widget build(BuildContext context) {
    final pages = [const UserHomeTab(), const DiscoveryTab(), const UserCallHistoryTab(), const UserWalletTab(), const UserProfileTab()];
    return Scaffold(
      body: SafeArea(child: Center(child: ConstrainedBox(constraints: const BoxConstraints(maxWidth: 430), child: pages[appState.userTab]))),
      bottomNavigationBar: AppBottomNav(index: appState.userTab, items: const [NavData(Icons.home_outlined, 'Home'), NavData(Icons.search_rounded, 'Discover'), NavData(Icons.history_rounded, 'Calls'), NavData(Icons.account_balance_wallet_outlined, 'Wallet'), NavData(Icons.person_outline_rounded, 'Profile')], onTap: appState.setUserTab),
    );
  }
}

class ListenerShell extends StatefulWidget {
  const ListenerShell({super.key});

  @override
  State<ListenerShell> createState() => _ListenerShellState();
}

class _ListenerShellState extends State<ListenerShell> {
  @override
  void initState() {
    super.initState();
    appState.addListener(_refresh);
  }

  @override
  void dispose() {
    appState.removeListener(_refresh);
    super.dispose();
  }

  void _refresh() => setState(() {});

  @override
  Widget build(BuildContext context) {
    final pages = [const ListenerDashboardTab(), const ListenerHistoryTab(), const ListenerPaymentsTab(), const ListenerProfileTab()];
    return Scaffold(
      body: SafeArea(child: Center(child: ConstrainedBox(constraints: const BoxConstraints(maxWidth: 430), child: pages[appState.listenerTab]))),
      bottomNavigationBar: AppBottomNav(index: appState.listenerTab, items: const [NavData(Icons.dashboard_outlined, 'Dashboard'), NavData(Icons.history_rounded, 'History'), NavData(Icons.account_balance_wallet_outlined, 'Payments'), NavData(Icons.person_outline_rounded, 'Profile')], onTap: appState.setListenerTab),
    );
  }
}

class AppBottomNav extends StatelessWidget {
  final int index;
  final List<NavData> items;
  final ValueChanged<int> onTap;

  const AppBottomNav({super.key, required this.index, required this.items, required this.onTap});

  @override
  Widget build(BuildContext context) {
    return NavigationBar(
      backgroundColor: Colors.white,
      indicatorColor: kPrimaryLight,
      selectedIndex: index,
      onDestinationSelected: onTap,
      destinations: [for (final item in items) NavigationDestination(icon: Icon(item.icon), selectedIcon: Icon(item.icon, color: kPrimary), label: item.label)],
    );
  }
}

class NavData {
  final IconData icon;
  final String label;
  const NavData(this.icon, this.label);
}

class UserHomeTab extends StatefulWidget {
  const UserHomeTab({super.key});

  @override
  State<UserHomeTab> createState() => _UserHomeTabState();
}

class _UserHomeTabState extends State<UserHomeTab> {
  late Future<List<DemoListener>> listenersFuture;

  @override
  void initState() {
    super.initState();
    listenersFuture = _loadListeners();
  }

  Future<List<DemoListener>> _loadListeners() async {
    try {
      final data = await ApiService.fetchListeners().timeout(const Duration(seconds: 2));
      final fromApi = data.map((item) => DemoListener.fromUser(UserModel.fromJson(item as Map<String, dynamic>))).toList();
      return fromApi.isEmpty ? demoListeners : fromApi;
    } catch (_) {
      return demoListeners;
    }
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<List<DemoListener>>(
      future: listenersFuture,
      builder: (context, snapshot) {
        final listeners = snapshot.data ?? demoListeners;
        return RefreshIndicator(
          color: kPrimary,
          onRefresh: () async => setState(() => listenersFuture = _loadListeners()),
          child: ListView(
            padding: const EdgeInsets.all(20),
            children: [
              Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [Column(crossAxisAlignment: CrossAxisAlignment.start, children: [const Text('Hello', style: TextStyle(color: kSecondary)), Text(appState.userName, style: const TextStyle(fontSize: 26, fontWeight: FontWeight.w900))]), IconButton.filledTonal(onPressed: () => go(context, const NotificationsPage()), icon: const Icon(Icons.notifications_none_rounded), style: IconButton.styleFrom(backgroundColor: Colors.white, foregroundColor: kText))]),
              const SizedBox(height: 16),
              WalletCard(label: 'Wallet balance', amount: 'Rs ${appState.wallet}', action: FilledButton.tonalIcon(onPressed: () => go(context, const AddMoneyPage()), icon: const Icon(Icons.add_rounded, size: 18), label: const Text('Add'), style: FilledButton.styleFrom(backgroundColor: Colors.white, foregroundColor: kPrimaryDark))),
              const SizedBox(height: 16),
              AppCard(color: kPrimary, onTap: () => appState.setUserTab(1), child: Row(children: [const Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('Find someone to talk', style: TextStyle(color: Colors.white, fontSize: 17, fontWeight: FontWeight.w900)), SizedBox(height: 3), Text('120 listeners available now', style: TextStyle(color: Color(0xFFFFD7AA), fontSize: 13))])), Container(width: 42, height: 42, decoration: const BoxDecoration(color: Color(0x2EFFFFFF), shape: BoxShape.circle), child: const Icon(Icons.search_rounded, color: Colors.white))])),
              SectionTitle('Top rated listeners', action: 'See all', onAction: () => appState.setUserTab(1)),
              for (final listener in listeners.take(3)) ...[ListenerCard(listener: listener), const SizedBox(height: 12)],
            ],
          ),
        );
      },
    );
  }
}

class DiscoveryTab extends StatefulWidget {
  const DiscoveryTab({super.key});

  @override
  State<DiscoveryTab> createState() => _DiscoveryTabState();
}

class _DiscoveryTabState extends State<DiscoveryTab> {
  String active = 'All';

  @override
  Widget build(BuildContext context) {
    final list = active == 'Available now' ? demoListeners.where((l) => l.availability == 'online').toList() : demoListeners;
    return ListView(
      padding: const EdgeInsets.all(20),
      children: [
        const Text('Find a listener', style: TextStyle(fontSize: 24, fontWeight: FontWeight.w900)),
        const SizedBox(height: 14),
        const TextField(decoration: InputDecoration(prefixIcon: Icon(Icons.search_rounded), hintText: 'Search by name or topic')),
        const SizedBox(height: 12),
        SingleChildScrollView(scrollDirection: Axis.horizontal, child: Row(children: ['All', 'Language', 'Gender', 'Price', 'Rating', 'Available now'].map((label) => Padding(padding: const EdgeInsets.only(right: 8), child: ChipPill(label, active: active == label, icon: label == 'All' ? Icons.tune_rounded : null, onTap: () => setState(() => active = label)))).toList())),
        const SizedBox(height: 14),
        Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [Text('${list.length} listeners', style: const TextStyle(color: kSecondary)), const Badge('Top rated')]),
        const SizedBox(height: 12),
        for (final listener in list) ...[ListenerCard(listener: listener), const SizedBox(height: 12)],
      ],
    );
  }
}

class ListenerCard extends StatelessWidget {
  final DemoListener listener;
  const ListenerCard({super.key, required this.listener});

  @override
  Widget build(BuildContext context) {
    final online = listener.availability == 'online';
    final busy = listener.availability == 'busy';
    return AppCard(
      onTap: () => go(context, ListenerDetailsPage(listener: listener)),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          AvatarCircle(listener.initials),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(children: [Expanded(child: Text(listener.name, style: const TextStyle(fontSize: 16.5, fontWeight: FontWeight.w900))), Text('Rs ${listener.price}/min', style: const TextStyle(color: kPrimaryDark, fontWeight: FontWeight.w900))]),
                const SizedBox(height: 3),
                RatingStars(listener.rating, reviews: listener.reviews, size: 14),
                const SizedBox(height: 5),
                Text(listener.languages.join(' - '), style: const TextStyle(color: kSecondary, fontSize: 13)),
                const SizedBox(height: 9),
                Row(children: [Icon(Icons.circle, size: 10, color: online ? kSuccess : busy ? kBusy : kMuted), const SizedBox(width: 6), Expanded(child: Text(online ? 'Available now' : busy ? 'On a call' : 'Offline', style: TextStyle(color: online ? kSuccess : busy ? kBusy : kMuted, fontSize: 12, fontWeight: FontWeight.w800))), FilledButton.icon(onPressed: online ? () => go(context, ListenerDetailsPage(listener: listener)) : null, icon: const Icon(Icons.phone_rounded, size: 14), label: Text(online ? 'Call' : busy ? 'Busy' : 'Offline'), style: FilledButton.styleFrom(backgroundColor: kPrimary, foregroundColor: Colors.white, minimumSize: const Size(82, 38), padding: const EdgeInsets.symmetric(horizontal: 10)))]),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class ListenerDetailsPage extends StatelessWidget {
  final DemoListener listener;
  const ListenerDetailsPage({super.key, required this.listener});

  @override
  Widget build(BuildContext context) {
    return AppScaffold(
      title: 'Listener profile',
      back: true,
      child: ListView(
        children: [
          Center(child: AvatarCircle(listener.initials, size: 92)),
          const SizedBox(height: 12),
          Row(mainAxisAlignment: MainAxisAlignment.center, children: [Text(listener.name, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w900)), const SizedBox(width: 5), const Icon(Icons.check_circle_rounded, color: kPrimary, size: 18)]),
          const SizedBox(height: 5),
          const Center(child: Text('Verified listener', style: TextStyle(color: kSecondary, fontWeight: FontWeight.w700))),
          const SizedBox(height: 6),
          Center(child: RatingStars(listener.rating, reviews: listener.reviews)),
          const SizedBox(height: 10),
          Row(mainAxisAlignment: MainAxisAlignment.center, children: [Text('Rs ${listener.price}/min', style: const TextStyle(color: kPrimaryDark, fontWeight: FontWeight.w900)), const SizedBox(width: 10), const Badge('Available now', color: kSuccess)]),
          const SizedBox(height: 16),
          AppCard(color: kSurfaceAlt, child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [const Text('About', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w900)), const SizedBox(height: 6), Text(listener.bio, style: const TextStyle(color: kSecondary, height: 1.45))])),
          const SectionTitle('Languages'),
          Wrap(spacing: 8, runSpacing: 8, children: listener.languages.map((l) => ChipPill(l, active: true)).toList()),
          const SectionTitle('Topics'),
          Wrap(spacing: 8, runSpacing: 8, children: listener.topics.map((l) => ChipPill(l, active: true)).toList()),
          const SectionTitle('Reviews (245)'),
          const ReviewCard(name: 'Ananya P.', text: 'Really kind and patient. I felt so much lighter after our chat.'),
          const SizedBox(height: 10),
          const ReviewCard(name: 'Vikram S.', text: 'Great listener, respectful throughout the call.'),
          const SizedBox(height: 18),
          ElevatedButton.icon(onPressed: () => go(context, RecordingConsentPage(listener: listener)), icon: const Icon(Icons.phone_rounded, size: 17), label: Text('Call now - Rs ${listener.price}/min')),
        ],
      ),
    );
  }
}

class RecordingConsentPage extends StatelessWidget {
  final DemoListener listener;
  const RecordingConsentPage({super.key, required this.listener});

  @override
  Widget build(BuildContext context) {
    return AppScaffold(
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          const Icon(Icons.fiber_manual_record_rounded, color: kError, size: 62),
          const SizedBox(height: 14),
          const Text('This call will be recorded', textAlign: TextAlign.center, style: TextStyle(fontSize: 23, fontWeight: FontWeight.w900)),
          const SizedBox(height: 8),
          const Text('Calls are recorded for safety and service-quality purposes only.', textAlign: TextAlign.center, style: TextStyle(color: kSecondary, height: 1.4)),
          const SizedBox(height: 22),
          const AppCard(color: kSurfaceAlt, child: Column(children: [InfoLine(Icons.shield_outlined, 'Used only to review reports of harassment, abuse or fraud'), SizedBox(height: 14), InfoLine(Icons.schedule_rounded, 'Stored securely for 90 days, then automatically deleted'), SizedBox(height: 14), InfoLine(Icons.lock_outline, 'Never shared, sold, or made public')])),
          const SizedBox(height: 24),
          ElevatedButton(onPressed: () => confirmCall(context, listener), child: const Text('I understand, continue')),
        ],
      ),
    );
  }
}

void confirmCall(BuildContext context, DemoListener listener) {
  showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    backgroundColor: Colors.white,
    shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(24))),
    builder: (sheetContext) => Padding(
      padding: const EdgeInsets.fromLTRB(22, 8, 22, 28),
      child: Column(mainAxisSize: MainAxisSize.min, children: [const Text('Start call?', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w900)), const SizedBox(height: 14), Row(mainAxisAlignment: MainAxisAlignment.center, children: [AvatarCircle(listener.initials, size: 52), const SizedBox(width: 10), Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(listener.name, style: const TextStyle(fontWeight: FontWeight.w900)), Text('Rs ${listener.price}/min', style: const TextStyle(color: kSecondary))])]), const SizedBox(height: 16), AppCard(color: kSurfaceAlt, child: Column(children: [MoneyRow('Wallet balance', 'Rs ${appState.wallet}'), MoneyRow('Rate', 'Rs ${listener.price}/min')])), const SizedBox(height: 18), Row(children: [Expanded(child: OutlinedButton(onPressed: () => Navigator.pop(sheetContext), child: const Text('Cancel'))), const SizedBox(width: 10), Expanded(child: ElevatedButton(onPressed: () => startCall(context, sheetContext, listener), child: const Text('Start call')))])]),
    ),
  );
}

Future<void> startCall(BuildContext context, BuildContext sheetContext, DemoListener listener) async {
  Navigator.pop(sheetContext);
  try {
    await ApiService.createSession(seekerId: appState.userId, listenerId: listener.id).timeout(const Duration(seconds: 2));
  } catch (_) {
    if (context.mounted) toast(context, 'Using demo call mode. Backend session was not reachable.');
  }
  if (context.mounted) go(context, ActiveCallPage(listener: listener));
}

class ActiveCallPage extends StatefulWidget {
  final DemoListener listener;
  const ActiveCallPage({super.key, required this.listener});

  @override
  State<ActiveCallPage> createState() => _ActiveCallPageState();
}

class _ActiveCallPageState extends State<ActiveCallPage> {
  int seconds = 0;
  bool muted = false;
  Timer? timer;

  @override
  void initState() {
    super.initState();
    timer = Timer.periodic(const Duration(seconds: 1), (_) => setState(() => seconds++));
  }

  @override
  void dispose() {
    timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final mins = seconds ~/ 60;
    final secs = (seconds % 60).toString().padLeft(2, '0');
    final cost = ((seconds / 60).ceil().clamp(1, 999)) * widget.listener.price;
    return Scaffold(
      body: Container(
        width: double.infinity,
        decoration: const BoxDecoration(gradient: LinearGradient(colors: [kPrimaryDark, Color(0xFF7C2D12)], begin: Alignment.topCenter, end: Alignment.bottomCenter)),
        child: SafeArea(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
              Column(children: [const Row(mainAxisAlignment: MainAxisAlignment.center, children: [Icon(Icons.fiber_manual_record_rounded, color: Color(0xFFFF8A80), size: 14), SizedBox(width: 6), Text('Recording', style: TextStyle(color: Color(0xFFFFB3AC), fontWeight: FontWeight.w900))]), const SizedBox(height: 28), AvatarCircle(widget.listener.initials, size: 100, bg: const Color(0x24FFFFFF)), const SizedBox(height: 14), Text(widget.listener.name, style: const TextStyle(color: Colors.white, fontSize: 24, fontWeight: FontWeight.w900)), const SizedBox(height: 5), Text('Connected - $mins:$secs', style: const TextStyle(color: Color(0xFFFFD7AA), fontSize: 15)), const SizedBox(height: 22), AppCard(color: const Color(0x18FFFFFF), child: Column(children: [MoneyRow('Rate', 'Rs ${widget.listener.price}/min', color: Colors.white, labelColor: const Color(0xFFFFD7AA)), MoneyRow('Current cost', 'Rs $cost', color: Colors.white, labelColor: const Color(0xFFFFD7AA)), MoneyRow('Wallet balance', 'Rs ${(appState.wallet - cost).clamp(0, 999999)}', color: Colors.white, labelColor: const Color(0xFFFFD7AA))]))]),
              Column(children: [Row(mainAxisAlignment: MainAxisAlignment.center, children: [CallCircle(icon: muted ? Icons.mic_off_rounded : Icons.mic_rounded, label: muted ? 'Unmute' : 'Mute', onTap: () => setState(() => muted = !muted)), const SizedBox(width: 26), CallCircle(icon: Icons.volume_up_rounded, label: 'Speaker', onTap: () => toast(context, 'Speaker toggled'))]), const SizedBox(height: 18), OutlinedButton(onPressed: () => toast(context, 'Low balance warning: about 2 minutes remaining.'), style: OutlinedButton.styleFrom(foregroundColor: Colors.white, side: const BorderSide(color: Color(0x55FFFFFF))), child: const Text('Simulate low balance')), const SizedBox(height: 10), ElevatedButton.icon(onPressed: () { appState.spend(cost); replace(context, RateReviewPage(listener: widget.listener)); }, icon: const Icon(Icons.call_end_rounded), label: const Text('End call'), style: ElevatedButton.styleFrom(backgroundColor: kError))]),
            ]),
          ),
        ),
      ),
    );
  }
}

class CallCircle extends StatelessWidget {
  final IconData icon;
  final String label;
  final VoidCallback onTap;
  const CallCircle({super.key, required this.icon, required this.label, required this.onTap});

  @override
  Widget build(BuildContext context) {
    return Column(children: [IconButton.filled(onPressed: onTap, icon: Icon(icon), style: IconButton.styleFrom(backgroundColor: const Color(0x24FFFFFF), foregroundColor: Colors.white, fixedSize: const Size(56, 56))), const SizedBox(height: 6), Text(label, style: const TextStyle(color: Color(0xFFFFD7AA), fontSize: 12))]);
  }
}

class UserWalletTab extends StatelessWidget {
  const UserWalletTab({super.key});

  @override
  Widget build(BuildContext context) {
    return ListView(padding: const EdgeInsets.all(20), children: [const Text('Wallet', style: TextStyle(fontSize: 24, fontWeight: FontWeight.w900)), const SizedBox(height: 16), WalletCard(label: 'Current balance', amount: 'Rs ${appState.wallet}', action: FilledButton.tonalIcon(onPressed: () => go(context, const AddMoneyPage()), icon: const Icon(Icons.add_rounded), label: const Text('Add money'), style: FilledButton.styleFrom(backgroundColor: Colors.white, foregroundColor: kPrimaryDark))), const SectionTitle('Transaction history'), const TxRow(title: 'Wallet recharge', sub: '12 Sep, 10:20 AM - UPI', amount: 'Rs 500', positive: true, status: 'Successful'), const TxRow(title: 'Call with Rahul', sub: '12 Sep, 10:32 AM - 10 min', amount: 'Rs 100', positive: false, status: 'Successful'), const TxRow(title: 'Wallet recharge', sub: '10 Sep, 6:00 PM - Card', amount: 'Rs 1,000', positive: true, status: 'Failed', statusColor: kError)]);
  }
}

class AddMoneyPage extends StatefulWidget {
  const AddMoneyPage({super.key});

  @override
  State<AddMoneyPage> createState() => _AddMoneyPageState();
}

class _AddMoneyPageState extends State<AddMoneyPage> {
  int amount = 500;

  @override
  Widget build(BuildContext context) {
    return AppScaffold(title: 'Add money', back: true, child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [TextField(keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Enter amount', prefixText: 'Rs '), onChanged: (v) => amount = int.tryParse(v) ?? amount), const SizedBox(height: 16), Wrap(spacing: 8, runSpacing: 8, children: [100, 200, 500, 1000, 2000].map((a) => ChipPill('Rs $a', active: amount == a, onTap: () => setState(() => amount = a))).toList()), const SizedBox(height: 24), ElevatedButton(onPressed: () => go(context, PaymentMethodPage(amount: amount)), child: const Text('Continue to payment'))]));
  }
}

class PaymentMethodPage extends StatelessWidget {
  final int amount;
  const PaymentMethodPage({super.key, required this.amount});

  @override
  Widget build(BuildContext context) {
    return AppScaffold(title: 'Payment', back: true, child: Column(children: [AppCard(color: kSurfaceAlt, child: Column(children: [const Text('Amount to add', style: TextStyle(color: kMuted)), Text('Rs $amount', style: const TextStyle(fontSize: 30, fontWeight: FontWeight.w900))])), const SectionTitle('Choose payment method'), const PaymentRow('UPI', Icons.send_rounded, selected: true), const PaymentRow('Credit / Debit card', Icons.credit_card_rounded), const PaymentRow('Net banking', Icons.account_balance_rounded), const SizedBox(height: 18), const AppCard(color: Color(0xFFEAF2FC), child: Row(children: [Icon(Icons.lock_outline, color: kInfo), SizedBox(width: 10), Expanded(child: Text('Payments are processed securely and encrypted end-to-end.', style: TextStyle(color: kSecondary)))])), const SizedBox(height: 20), ElevatedButton(onPressed: () { appState.addMoney(amount); replace(context, PaymentSuccessPage(amount: amount)); }, child: Text('Pay Rs $amount'))]));
  }
}

class PaymentSuccessPage extends StatelessWidget {
  final int amount;
  const PaymentSuccessPage({super.key, required this.amount});

  @override
  Widget build(BuildContext context) {
    return AppScaffold(child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [const Icon(Icons.check_circle_rounded, color: kSuccess, size: 86), const SizedBox(height: 18), const Text('Payment successful', style: TextStyle(fontSize: 24, fontWeight: FontWeight.w900)), const SizedBox(height: 8), Text('Rs $amount has been added to your wallet.', style: const TextStyle(color: kSecondary)), const SizedBox(height: 24), ElevatedButton(onPressed: () { Navigator.popUntil(context, (route) => route.isFirst); appState.setUserTab(3); }, child: const Text('View wallet'))]));
  }
}

class UserCallHistoryTab extends StatelessWidget {
  const UserCallHistoryTab({super.key});

  @override
  Widget build(BuildContext context) {
    return ListView(padding: const EdgeInsets.all(20), children: [const Text('Call history', style: TextStyle(fontSize: 24, fontWeight: FontWeight.w900)), const SizedBox(height: 14), const Wrap(spacing: 8, children: [ChipPill('All', active: true), ChipPill('Completed'), ChipPill('Cancelled'), ChipPill('Failed')]), const SizedBox(height: 16), CallHistoryRow(name: 'Rahul Mehta', duration: '12 min', amount: 'Rs 120', date: '12 Sep, 10:32 AM', onTap: () => go(context, const CallDetailsPage())), const CallHistoryRow(name: 'Amit Verma', duration: '5 min', amount: 'Rs 100', date: '11 Sep, 8:20 PM'), const CallHistoryRow(name: 'Sana Sheikh', duration: '0 min', amount: 'Rs 0', date: '9 Sep, 5:14 PM', status: 'Cancelled', color: kMuted)]);
  }
}

class CallDetailsPage extends StatelessWidget {
  const CallDetailsPage({super.key});

  @override
  Widget build(BuildContext context) {
    return AppScaffold(title: 'Call details', back: true, child: Column(children: [const AppCard(child: Column(children: [AvatarCircle('RM', size: 70), SizedBox(height: 10), Text('Rahul Mehta', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 17)), SizedBox(height: 6), Badge('Completed', color: kSuccess)])), const SizedBox(height: 16), const AppCard(color: kSurfaceAlt, child: Column(children: [MoneyRow('Date & time', '12 Sep, 10:32 AM'), MoneyRow('Duration', '12 min 04 sec'), MoneyRow('Rate', 'Rs 10/min'), MoneyRow('Amount charged', 'Rs 120'), MoneyRow('Transaction ID', 'TXN82910445'), MoneyRow('Recording', 'Available', color: kInfo)])), const SizedBox(height: 20), Row(children: [Expanded(child: OutlinedButton.icon(onPressed: () => go(context, const ReportPage()), icon: const Icon(Icons.flag_outlined), label: const Text('Report'))), const SizedBox(width: 10), Expanded(child: ElevatedButton.icon(onPressed: () => go(context, RateReviewPage(listener: demoListeners[0])), icon: const Icon(Icons.star_rounded), label: const Text('Rate')))])]));
  }
}

class RateReviewPage extends StatelessWidget {
  final DemoListener listener;
  const RateReviewPage({super.key, required this.listener});

  @override
  Widget build(BuildContext context) {
    return AppScaffold(title: 'Rate your conversation', back: true, child: ListView(children: [AvatarCircle(listener.initials, size: 70), const SizedBox(height: 10), Text('How was your conversation with ${listener.name.split(' ').first}?', textAlign: TextAlign.center, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w900)), const SizedBox(height: 14), const Row(mainAxisAlignment: MainAxisAlignment.center, children: [Icon(Icons.star_rounded, color: kPrimary, size: 34), Icon(Icons.star_rounded, color: kPrimary, size: 34), Icon(Icons.star_rounded, color: kPrimary, size: 34), Icon(Icons.star_rounded, color: kPrimary, size: 34), Icon(Icons.star_rounded, color: kPrimary, size: 34)]), const SectionTitle('What stood out?'), const Wrap(spacing: 8, runSpacing: 8, children: [ChipPill('Friendly', active: true), ChipPill('Good listener', active: true), ChipPill('Respectful', active: true), ChipPill('Helpful')]), const SizedBox(height: 18), const TextField(maxLines: 4, decoration: InputDecoration(labelText: 'Write a review (optional)')), const SizedBox(height: 20), ElevatedButton(onPressed: () { Navigator.popUntil(context, (route) => route.isFirst); toast(context, 'Review submitted'); }, child: const Text('Submit review'))]));
  }
}

class ReportPage extends StatelessWidget {
  const ReportPage({super.key});

  @override
  Widget build(BuildContext context) {
    return AppScaffold(title: 'Report an issue', back: true, child: ListView(children: [const Text('Reports are reviewed by our safety team. Your identity stays confidential.', style: TextStyle(color: kSecondary, height: 1.4)), const SizedBox(height: 12), for (final reason in ['Harassment', 'Abuse', 'Sexual / inappropriate content', 'Fraud', 'Impersonation', 'Unsafe behaviour', 'Other']) RadioListTile<String>(value: reason, groupValue: 'Harassment', activeColor: kPrimary, contentPadding: EdgeInsets.zero, onChanged: (_) {}, title: Text(reason, style: const TextStyle(fontWeight: FontWeight.w700))), const SizedBox(height: 12), const TextField(maxLines: 4, decoration: InputDecoration(labelText: 'Tell us more')), const SizedBox(height: 16), ElevatedButton(onPressed: () => reportSubmitted(context), style: ElevatedButton.styleFrom(backgroundColor: kError), child: const Text('Submit report')), const SizedBox(height: 10), OutlinedButton(onPressed: () => toast(context, 'Listener blocked'), child: const Text('Block this listener'))]));
  }
}

void reportSubmitted(BuildContext context) {
  showDialog<void>(context: context, builder: (dialogContext) => AlertDialog(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)), icon: const Icon(Icons.check_circle_rounded, color: kSuccess, size: 48), title: const Text('Report submitted'), content: const Text('Our safety team will review this within 24 hours.'), actions: [ElevatedButton(onPressed: () { Navigator.pop(dialogContext); Navigator.pop(context); }, child: const Text('Done'))]));
}

class UserProfileTab extends StatelessWidget {
  const UserProfileTab({super.key});

  @override
  Widget build(BuildContext context) {
    return ListView(padding: const EdgeInsets.all(20), children: [const Text('Profile', style: TextStyle(fontSize: 24, fontWeight: FontWeight.w900)), const SizedBox(height: 18), Center(child: AvatarCircle(listenerInitials(appState.userName), size: 88)), const SizedBox(height: 10), Center(child: Text(appState.userName, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w900))), const SizedBox(height: 18), AppCard(child: Column(children: [const ProfileRow('Personal information'), ProfileRow('Wallet - Rs ${appState.wallet}', onTap: () => appState.setUserTab(3)), ProfileRow('Call history', onTap: () => appState.setUserTab(2)), const ProfileRow('Verification - Not verified')])), const SectionTitle('Preferences'), AppCard(child: Column(children: [ProfileRow('Notifications', onTap: () => go(context, const NotificationsPage())), const ProfileRow('Privacy'), ProfileRow('Safety & guidelines', onTap: () => go(context, const SafetyPage())), const ProfileRow('Terms of service'), const ProfileRow('Help & support')])), const SizedBox(height: 18), OutlinedButton.icon(onPressed: () => replace(context, const WelcomePage()), icon: const Icon(Icons.logout_rounded, color: kError), label: const Text('Log out', style: TextStyle(color: kError)))]);
  }
}

class NotificationsPage extends StatelessWidget {
  const NotificationsPage({super.key});

  @override
  Widget build(BuildContext context) {
    return const AppScaffold(title: 'Notifications', back: true, child: NotificationList());
  }
}

class NotificationList extends StatelessWidget {
  const NotificationList({super.key});

  @override
  Widget build(BuildContext context) {
    return ListView(children: const [NotificationRow(Icons.account_balance_wallet_outlined, 'Your payment of Rs 500 was successful.', '2m ago', unread: true), NotificationRow(Icons.phone_rounded, 'Rahul accepted your call.', '1h ago', unread: true), NotificationRow(Icons.call_end_rounded, 'Your call has ended.', '1h ago'), NotificationRow(Icons.warning_amber_rounded, 'Your wallet balance is low.', '3h ago'), NotificationRow(Icons.check_circle_outline_rounded, 'Your listener verification has been approved.', '1d ago')]);
  }
}

class SafetyPage extends StatelessWidget {
  const SafetyPage({super.key});

  @override
  Widget build(BuildContext context) {
    return const AppScaffold(title: 'Safety & guidelines', back: true, child: SafetyList());
  }
}

class SafetyList extends StatelessWidget {
  const SafetyList({super.key});

  @override
  Widget build(BuildContext context) {
    return ListView(children: const [AppCard(color: Color(0xFFEAF2FC), child: Row(children: [Icon(Icons.shield_outlined, color: kInfo), SizedBox(width: 10), Expanded(child: Text('Sukoon is a peer-listening space for friendly conversation, not a clinical or medical service.', style: TextStyle(color: kSecondary)))])), SectionTitle('Community rules'), InfoLine(Icons.shield_outlined, 'Listeners are not clinicians and must not claim medical qualifications.'), SizedBox(height: 16), InfoLine(Icons.close_rounded, 'No harassment, abuse, threats, or disrespectful behaviour.'), SizedBox(height: 16), InfoLine(Icons.close_rounded, 'No sexual content, requests, or inappropriate conversations.'), SizedBox(height: 16), InfoLine(Icons.flag_outlined, 'Report and block anytime from call details or profile.'), SizedBox(height: 16), InfoLine(Icons.warning_amber_rounded, 'In a crisis, contact local emergency services or a crisis helpline.')]);
  }
}

class ListenerDashboardTab extends StatelessWidget {
  const ListenerDashboardTab({super.key});

  @override
  Widget build(BuildContext context) {
    return ListView(padding: const EdgeInsets.all(20), children: [Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [const Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('Good morning', style: TextStyle(color: kSecondary)), Text('Meera', style: TextStyle(fontSize: 26, fontWeight: FontWeight.w900))]), IconButton.filledTonal(onPressed: () => go(context, const NotificationsPage()), icon: const Icon(Icons.notifications_none_rounded), style: IconButton.styleFrom(backgroundColor: Colors.white))]), const SizedBox(height: 16), appState.listenerOnline ? WalletCard(label: 'You are online', amount: 'Ready for calls', action: FilledButton.tonal(onPressed: () => appState.setListenerOnline(false), style: FilledButton.styleFrom(backgroundColor: Colors.white, foregroundColor: kPrimaryDark), child: const Text('Go offline'))) : AppCard(child: Column(children: [const Icon(Icons.wifi_off_rounded, color: kMuted, size: 48), const SizedBox(height: 10), const Text('You are currently offline', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w900)), const SizedBox(height: 6), const Text('Go online to start receiving calls from users.', textAlign: TextAlign.center, style: TextStyle(color: kSecondary)), const SizedBox(height: 16), ElevatedButton.icon(onPressed: () => appState.setListenerOnline(true), icon: const Icon(Icons.phone_rounded), label: const Text('Go online'))])), const SizedBox(height: 16), const Row(children: [Expanded(child: StatCard('Today earnings', 'Rs 2,450')), SizedBox(width: 10), Expanded(child: StatCard('Calls today', '8'))]), const SizedBox(height: 10), const Row(children: [Expanded(child: StatCard('Available balance', 'Rs 12,500')), SizedBox(width: 10), Expanded(child: StatCard('Average rating', '4.8'))]), const SectionTitle('Recent calls'), const CallHistoryRow(name: 'Aarav S.', duration: '12 min', amount: 'Rs 120', date: 'Today, 9:40 AM'), const CallHistoryRow(name: 'Priya K.', duration: '5 min', amount: 'Rs 50', date: 'Today, 8:15 AM'), const SizedBox(height: 16), OutlinedButton.icon(onPressed: () => go(context, const IncomingCallPage()), icon: const Icon(Icons.phone_in_talk_rounded), label: const Text('Simulate incoming call'))]);
  }
}

class IncomingCallPage extends StatelessWidget {
  const IncomingCallPage({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(body: Container(decoration: const BoxDecoration(gradient: LinearGradient(colors: [kPrimaryDark, Color(0xFF7C2D12)], begin: Alignment.topCenter, end: Alignment.bottomCenter)), child: SafeArea(child: Padding(padding: const EdgeInsets.all(26), child: Column(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [const Column(children: [Text('Incoming call', style: TextStyle(color: Color(0xFFFFD7AA), fontWeight: FontWeight.w800)), SizedBox(height: 26), AvatarCircle('AS', size: 110, bg: Color(0x24FFFFFF)), SizedBox(height: 16), Text('Aarav Sharma', style: TextStyle(color: Colors.white, fontSize: 24, fontWeight: FontWeight.w900)), SizedBox(height: 4), Text('Wants to talk - Career, General chat', style: TextStyle(color: Color(0xFFFFD7AA)))]), Row(mainAxisAlignment: MainAxisAlignment.spaceEvenly, children: [CallCircle(icon: Icons.call_end_rounded, label: 'Decline', onTap: () => Navigator.pop(context)), CallCircle(icon: Icons.phone_rounded, label: 'Accept', onTap: () => replace(context, ActiveCallPage(listener: demoListeners.first)))])])))));
  }
}

class ListenerHistoryTab extends StatelessWidget {
  const ListenerHistoryTab({super.key});

  @override
  Widget build(BuildContext context) {
    return ListView(padding: const EdgeInsets.all(20), children: const [Text('Call history', style: TextStyle(fontSize: 24, fontWeight: FontWeight.w900)), SizedBox(height: 14), Wrap(spacing: 8, children: [ChipPill('All', active: true), ChipPill('Completed'), ChipPill('Cancelled'), ChipPill('Missed')]), SizedBox(height: 16), CallHistoryRow(name: 'Aarav Sharma', duration: '12 min', amount: 'Rs 120', date: 'Today, 9:40 AM'), CallHistoryRow(name: 'Priya Kulkarni', duration: '5 min', amount: 'Rs 50', date: 'Today, 8:15 AM'), CallHistoryRow(name: 'Rohit Verma', duration: '0 min', amount: 'Rs 0', date: 'Yesterday, 6:02 PM', status: 'Cancelled', color: kMuted)]);
  }
}

class ListenerPaymentsTab extends StatelessWidget {
  const ListenerPaymentsTab({super.key});

  @override
  Widget build(BuildContext context) {
    return ListView(padding: const EdgeInsets.all(20), children: [const Text('Payments', style: TextStyle(fontSize: 24, fontWeight: FontWeight.w900)), const SizedBox(height: 16), WalletCard(label: 'Available earnings', amount: 'Rs 12,450', action: FilledButton.tonalIcon(onPressed: () => go(context, const WithdrawPage()), icon: const Icon(Icons.account_balance_rounded), label: const Text('Withdraw'), style: FilledButton.styleFrom(backgroundColor: Colors.white, foregroundColor: kPrimaryDark))), const SizedBox(height: 16), const Row(children: [Expanded(child: StatCard('Today', 'Rs 1,250')), SizedBox(width: 8), Expanded(child: StatCard('This week', 'Rs 7,500')), SizedBox(width: 8), Expanded(child: StatCard('This month', 'Rs 24,500'))]), const SectionTitle('Transactions'), const TxRow(title: 'Call with Amit', sub: '12 Sep - 12 min', amount: 'Rs 200', positive: true), const TxRow(title: 'Call with Rahul', sub: '11 Sep - 18 min', amount: 'Rs 350', positive: true), const TxRow(title: 'Withdrawal', sub: '10 Sep - Bank transfer', amount: 'Rs 2,000', positive: false, status: 'Successful')]);
  }
}

class WithdrawPage extends StatelessWidget {
  const WithdrawPage({super.key});

  @override
  Widget build(BuildContext context) {
    return AppScaffold(title: 'Withdraw earnings', back: true, child: ListView(children: [const AppCard(color: kSurfaceAlt, child: Column(children: [Text('Available balance', style: TextStyle(color: kMuted)), Text('Rs 12,450', style: TextStyle(fontSize: 30, fontWeight: FontWeight.w900))])), const SizedBox(height: 18), const TextField(decoration: InputDecoration(labelText: 'Withdrawal amount', prefixText: 'Rs ')), const SizedBox(height: 14), const Wrap(spacing: 8, children: [ChipPill('Rs 1,000'), ChipPill('Rs 2,500'), ChipPill('Rs 5,000', active: true), ChipPill('Max')]), const SizedBox(height: 18), const AppCard(color: kSurfaceAlt, child: Column(children: [MoneyRow('Withdrawal amount', 'Rs 5,000'), MoneyRow('Processing fee', '- Rs 0', color: kError), Divider(), MoneyRow('You will receive', 'Rs 5,000', big: true, color: kPrimaryDark)])), const SizedBox(height: 20), ElevatedButton(onPressed: () => replace(context, const WithdrawSuccessPage()), child: const Text('Confirm withdrawal'))]));
  }
}

class WithdrawSuccessPage extends StatelessWidget {
  const WithdrawSuccessPage({super.key});

  @override
  Widget build(BuildContext context) {
    return AppScaffold(child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [const Icon(Icons.check_circle_rounded, color: kSuccess, size: 86), const SizedBox(height: 18), const Text('Withdrawal request submitted', textAlign: TextAlign.center, style: TextStyle(fontSize: 24, fontWeight: FontWeight.w900)), const SizedBox(height: 8), const Text('Rs 5,000 will be credited to your bank account within 24 hours.', textAlign: TextAlign.center, style: TextStyle(color: kSecondary)), const SizedBox(height: 14), const Badge('Pending', color: kWarning), const SizedBox(height: 24), ElevatedButton(onPressed: () => Navigator.popUntil(context, (r) => r.isFirst), child: const Text('Back to payments'))]));
  }
}

class ListenerProfileTab extends StatelessWidget {
  const ListenerProfileTab({super.key});

  @override
  Widget build(BuildContext context) {
    return ListView(padding: const EdgeInsets.all(20), children: [const Text('Profile', style: TextStyle(fontSize: 24, fontWeight: FontWeight.w900)), const SizedBox(height: 18), const Center(child: AvatarCircle('MN', size: 88)), const SizedBox(height: 10), const Center(child: Text('Meera Nair', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w900))), const SizedBox(height: 5), const Center(child: Badge('Verified listener', color: kSuccess, icon: Icons.check_circle_outline_rounded)), const SizedBox(height: 18), const AppCard(child: Column(children: [ProfileRow('Personal information'), ProfileRow('Listener profile & topics'), ProfileRow('Languages'), ProfileRow('Pricing - Rs 10/min'), ProfileRow('Bank details'), ProfileRow('KYC status - Verified'), ProfileRow('Commission agreement (20%)')])), const SectionTitle('Preferences'), AppCard(child: Column(children: [const ProfileRow('Notifications'), const ProfileRow('Privacy'), ProfileRow('Safety & guidelines', onTap: () => go(context, const SafetyPage())), const ProfileRow('Terms of service')])), const SizedBox(height: 18), OutlinedButton.icon(onPressed: () => replace(context, const WelcomePage()), icon: const Icon(Icons.logout_rounded, color: kError), label: const Text('Log out', style: TextStyle(color: kError)))]);
  }
}

class MoneyRow extends StatelessWidget {
  final String label;
  final String value;
  final Color? color;
  final Color labelColor;
  final bool big;

  const MoneyRow(this.label, this.value, {super.key, this.color, this.labelColor = kSecondary, this.big = false});

  @override
  Widget build(BuildContext context) {
    return Padding(padding: const EdgeInsets.symmetric(vertical: 5), child: Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [Flexible(child: Text(label, style: TextStyle(color: labelColor, fontSize: big ? 16 : 14, fontWeight: big ? FontWeight.w900 : FontWeight.w500))), Text(value, style: TextStyle(color: color ?? kText, fontSize: big ? 18 : 14, fontWeight: FontWeight.w900))]));
  }
}

class InfoLine extends StatelessWidget {
  final IconData icon;
  final String text;
  const InfoLine(this.icon, this.text, {super.key});

  @override
  Widget build(BuildContext context) {
    return Row(crossAxisAlignment: CrossAxisAlignment.start, children: [Icon(icon, color: kPrimaryDark, size: 20), const SizedBox(width: 10), Expanded(child: Text(text, style: const TextStyle(color: kSecondary, height: 1.4)))]);
  }
}

class ReviewCard extends StatelessWidget {
  final String name;
  final String text;
  const ReviewCard({super.key, required this.name, required this.text});

  @override
  Widget build(BuildContext context) {
    return AppCard(color: kSurfaceAlt, child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [Text(name, style: const TextStyle(fontWeight: FontWeight.w900)), const RatingStars(5, size: 14)]), const SizedBox(height: 6), Text(text, style: const TextStyle(color: kSecondary, height: 1.4))]));
  }
}

class TxRow extends StatelessWidget {
  final String title;
  final String sub;
  final String amount;
  final bool positive;
  final String? status;
  final Color statusColor;

  const TxRow({super.key, required this.title, required this.sub, required this.amount, required this.positive, this.status, this.statusColor = kSuccess});

  @override
  Widget build(BuildContext context) {
    return Padding(padding: const EdgeInsets.only(bottom: 10), child: AppCard(padding: const EdgeInsets.all(13), child: Row(children: [Container(width: 38, height: 38, decoration: BoxDecoration(color: (positive ? kSuccess : kError).withOpacity(.1), shape: BoxShape.circle), child: Icon(positive ? Icons.arrow_downward_rounded : Icons.arrow_outward_rounded, color: positive ? kSuccess : kError, size: 18)), const SizedBox(width: 12), Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(title, style: const TextStyle(fontWeight: FontWeight.w900)), const SizedBox(height: 2), Text(sub, style: const TextStyle(color: kSecondary, fontSize: 12.5))])), Column(crossAxisAlignment: CrossAxisAlignment.end, children: [Text('${positive ? '+' : '-'}$amount', style: TextStyle(color: positive ? kSuccess : kText, fontWeight: FontWeight.w900)), if (status != null) Badge(status!, color: statusColor)])])));
  }
}

class PaymentRow extends StatelessWidget {
  final String label;
  final IconData icon;
  final bool selected;

  const PaymentRow(this.label, this.icon, {super.key, this.selected = false});

  @override
  Widget build(BuildContext context) {
    return Padding(padding: const EdgeInsets.only(bottom: 10), child: AppCard(child: Row(children: [Icon(icon, color: kPrimaryDark), const SizedBox(width: 12), Expanded(child: Text(label, style: const TextStyle(fontWeight: FontWeight.w800))), Radio<bool>(value: true, groupValue: selected, activeColor: kPrimary, onChanged: (_) {})])));
  }
}

class CallHistoryRow extends StatelessWidget {
  final String name;
  final String duration;
  final String amount;
  final String date;
  final String status;
  final Color color;
  final VoidCallback? onTap;

  const CallHistoryRow({super.key, required this.name, required this.duration, required this.amount, required this.date, this.status = 'Completed', this.color = kSuccess, this.onTap});

  @override
  Widget build(BuildContext context) {
    return Padding(padding: const EdgeInsets.only(bottom: 10), child: AppCard(onTap: onTap, child: Row(children: [AvatarCircle(listenerInitials(name), size: 46), const SizedBox(width: 12), Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('Call with $name', style: const TextStyle(fontWeight: FontWeight.w900)), const SizedBox(height: 3), Text('$duration - $date', style: const TextStyle(color: kSecondary, fontSize: 12.5))])), Column(crossAxisAlignment: CrossAxisAlignment.end, children: [Text(amount, style: const TextStyle(fontWeight: FontWeight.w900)), Badge(status, color: color)])])));
  }
}

class ProfileRow extends StatelessWidget {
  final String label;
  final VoidCallback? onTap;
  const ProfileRow(this.label, {super.key, this.onTap});

  @override
  Widget build(BuildContext context) {
    return InkWell(onTap: onTap ?? () => toast(context, '$label opened'), child: Padding(padding: const EdgeInsets.symmetric(vertical: 13), child: Row(children: [Expanded(child: Text(label, style: const TextStyle(fontWeight: FontWeight.w800))), const Icon(Icons.chevron_right_rounded, color: kSecondary)])));
  }
}

class NotificationRow extends StatelessWidget {
  final IconData icon;
  final String text;
  final String time;
  final bool unread;

  const NotificationRow(this.icon, this.text, this.time, {super.key, this.unread = false});

  @override
  Widget build(BuildContext context) {
    return Padding(padding: const EdgeInsets.only(bottom: 10), child: AppCard(child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [Container(width: 40, height: 40, decoration: const BoxDecoration(color: kPrimaryLight, shape: BoxShape.circle), child: Icon(icon, color: kPrimaryDark, size: 18)), const SizedBox(width: 12), Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(text, style: const TextStyle(fontWeight: FontWeight.w800)), const SizedBox(height: 3), Text(time, style: const TextStyle(color: kMuted, fontSize: 12))])), if (unread) Container(width: 8, height: 8, margin: const EdgeInsets.only(top: 8), decoration: const BoxDecoration(color: kPrimary, shape: BoxShape.circle))])));
  }
}

class StatCard extends StatelessWidget {
  final String label;
  final String value;
  const StatCard(this.label, this.value, {super.key});

  @override
  Widget build(BuildContext context) {
    return AppCard(padding: const EdgeInsets.all(13), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(label, style: const TextStyle(color: kMuted, fontSize: 12)), const SizedBox(height: 5), Text(value, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w900))]));
  }
}
