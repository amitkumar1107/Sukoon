from django.contrib.auth.models import AbstractUser
from django.db import models


class UserProfile(AbstractUser):
    ROLE_CHOICES = (
        ('seeker', 'Seeker'),
        ('listener', 'Listener'),
    )

    role = models.CharField(max_length=20, choices=ROLE_CHOICES, default='seeker')
    phone_number = models.CharField(max_length=20, blank=True, default='')
    city = models.CharField(max_length=100, blank=True, default='')
    bio = models.TextField(blank=True, default='')
    is_verified = models.BooleanField(default=False)
    availability = models.CharField(max_length=30, default='available')

    def __str__(self):
        return self.username
