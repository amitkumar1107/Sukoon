from django.db import models

from users.models import UserProfile


class SessionCall(models.Model):
    STATUS_CHOICES = (
        ('waiting', 'Waiting'),
        ('connected', 'Connected'),
        ('ended', 'Ended'),
    )

    seeker = models.ForeignKey(UserProfile, on_delete=models.CASCADE, related_name='seeker_calls')
    listener = models.ForeignKey(UserProfile, on_delete=models.CASCADE, related_name='listener_calls')
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='waiting')
    started_at = models.DateTimeField(auto_now_add=True)
    ended_at = models.DateTimeField(null=True, blank=True)
    notes = models.TextField(blank=True, default='')

    def __str__(self):
        return f'{self.seeker} -> {self.listener} ({self.status})'
