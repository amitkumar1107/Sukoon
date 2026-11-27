from rest_framework import serializers

from .models import UserProfile


class UserProfileSerializer(serializers.ModelSerializer):
    class Meta:
        model = UserProfile
        fields = (
            'id',
            'username',
            'email',
            'first_name',
            'last_name',
            'role',
            'phone_number',
            'city',
            'bio',
            'is_verified',
            'availability',
        )
        read_only_fields = ('id', 'is_verified')


class RegisterSerializer(serializers.ModelSerializer):
    password = serializers.CharField(write_only=True)
    phone_number = serializers.CharField(required=False, allow_blank=True)

    class Meta:
        model = UserProfile
        fields = (
            'id',
            'username',
            'email',
            'password',
            'first_name',
            'last_name',
            'role',
            'phone_number',
            'city',
            'bio',
        )

    def validate_role(self, value):
        valid_roles = {role for role, _ in UserProfile.ROLE_CHOICES}
        if value not in valid_roles:
            raise serializers.ValidationError('Role must be either seeker or listener.')
        return value

    def validate(self, attrs):
        email = (attrs.get('email') or '').strip()
        role = attrs.get('role')

        if email and role:
            if UserProfile.objects.filter(email__iexact=email, role=role).exists():
                raise serializers.ValidationError({'email': 'This email is already registered for this role.'})

        return attrs

    def create(self, validated_data):
        password = validated_data.pop('password')
        user = UserProfile(**validated_data)
        user.set_password(password)
        user.save()
        return user
