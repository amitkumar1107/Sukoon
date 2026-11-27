class UserModel {
  final int id;
  final String username;
  final String email;
  final String firstName;
  final String lastName;
  final String role;
  final String city;
  final String bio;
  final bool isVerified;
  final String availability;

  UserModel({
    required this.id,
    required this.username,
    required this.email,
    required this.firstName,
    required this.lastName,
    required this.role,
    required this.city,
    required this.bio,
    required this.isVerified,
    required this.availability,
  });

  factory UserModel.fromJson(Map<String, dynamic> json) {
    return UserModel(
      id: json['id'] ?? 0,
      username: json['username'] ?? '',
      email: json['email'] ?? '',
      firstName: json['first_name'] ?? '',
      lastName: json['last_name'] ?? '',
      role: json['role'] ?? 'seeker',
      city: json['city'] ?? '',
      bio: json['bio'] ?? '',
      isVerified: json['is_verified'] ?? false,
      availability: json['availability'] ?? 'available',
    );
  }
}
