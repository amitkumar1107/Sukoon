import 'package:flutter/material.dart';

class GuidelinesPage extends StatefulWidget {
  const GuidelinesPage({super.key, required this.load});
  final Future<Map<String, dynamic>> Function() load;

  @override
  State<GuidelinesPage> createState() => _GuidelinesPageState();
}

class _GuidelinesPageState extends State<GuidelinesPage> {
  late Future<Map<String, dynamic>> _guidelines = widget.load();

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Safety & community guidelines')),
        body: SafeArea(
            child: Center(
                child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 560),
          child: FutureBuilder(
            future: _guidelines,
            builder: (context, snapshot) {
              if (snapshot.connectionState == ConnectionState.waiting) {
                return const Center(child: CircularProgressIndicator());
              }
              final body = snapshot.data?['body'] as String?;
              if (body == null) {
                return Center(
                    child: Column(mainAxisSize: MainAxisSize.min, children: [
                  const Text('The guidelines could not be loaded.'),
                  TextButton(
                      onPressed: () => setState(() {
                            _guidelines = widget.load();
                          }),
                      child: const Text('Retry')),
                ]));
              }
              return ListView(padding: const EdgeInsets.all(20), children: [
                for (final line in body.trim().split('\n'))
                  if (line.trim().isEmpty)
                    const SizedBox(height: 14)
                  else if (RegExp(r'^#{1,3} ').hasMatch(line))
                    Text(line.replaceFirst(RegExp(r'^#{1,3} '), ''),
                        style: Theme.of(context).textTheme.titleMedium)
                  else
                    Text(line.startsWith('- ')
                        ? '• ${line.substring(2)}'
                        : line),
                const SizedBox(height: 24),
                OutlinedButton(
                    onPressed: () => Navigator.pop(context),
                    child: const Text('Back to profile')),
              ]);
            },
          ),
        ))),
      );
}
