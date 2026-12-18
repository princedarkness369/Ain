class UserModel {
  final String userId;
  final String fullName;
  final String role; // farmer, agronomist, researcher
  final String? phoneNumber;
  final String? email;
  final String? assignedRegion;
  final String? companyName;
  final String? profilePhotoBase64;
  final String token;

  const UserModel({
    required this.userId,
    required this.fullName,
    required this.role,
    this.phoneNumber,
    this.email,
    this.assignedRegion,
    this.companyName,
    this.profilePhotoBase64,
    required this.token,
  });

  UserModel copyWith({
    String? fullName,
    String? phoneNumber,
    String? email,
    String? assignedRegion,
    String? companyName,
    String? profilePhotoBase64,
  }) {
    return UserModel(
      userId: userId,
      fullName: fullName ?? this.fullName,
      role: role,
      phoneNumber: phoneNumber ?? this.phoneNumber,
      email: email ?? this.email,
      assignedRegion: assignedRegion ?? this.assignedRegion,
      companyName: companyName ?? this.companyName,
      profilePhotoBase64: profilePhotoBase64 ?? this.profilePhotoBase64,
      token: token,
    );
  }

  factory UserModel.fromJson(Map<String, dynamic> json) {
    final userObj = json['user'] is Map<String, dynamic>
        ? json['user'] as Map<String, dynamic>
        : json;
    return UserModel(
      userId: (userObj['user_id'] ?? json['user_id'] ?? '').toString(),
      fullName: (userObj['full_name'] ?? json['full_name'] ?? 'Field User').toString(),
      role: (userObj['role'] ?? json['role'] ?? 'farmer').toString().toLowerCase(),
      phoneNumber: userObj['phone_number']?.toString(),
      email: userObj['email']?.toString(),
      assignedRegion: userObj['assigned_region']?.toString(),
      companyName: userObj['company_name']?.toString(),
      profilePhotoBase64: userObj['profile_photo_b64']?.toString(),
      token: (json['access_token'] ?? json['token'] ?? '').toString(),
    );
  }

  Map<String, dynamic> toJson() => {
        'user_id': userId,
        'full_name': fullName,
        'role': role,
        if (phoneNumber != null) 'phone_number': phoneNumber,
        if (email != null) 'email': email,
        'assigned_region': assignedRegion,
        'company_name': companyName,
        if (profilePhotoBase64 != null) 'profile_photo_b64': profilePhotoBase64,
        'token': token,
      };
}
