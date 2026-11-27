from django.test import TestCase
from django.urls import reverse

from .models import UserProfile


class SessionFlowTests(TestCase):
    def setUp(self):
        self.seeker = UserProfile.objects.create_user(
            username='seeker_alpha',
            password='demo123',
            email='seeker@example.com',
            role='seeker',
            first_name='Seeker',
            last_name='Alpha',
        )
        self.listener = UserProfile.objects.create_user(
            username='listener_alpha',
            password='demo123',
            email='listener@example.com',
            role='listener',
            first_name='Listener',
            last_name='Alpha',
            availability='available',
        )

    def test_create_session_for_valid_seeker_and_listener(self):
        response = self.client.post(
            reverse('session-create'),
            {'seeker_id': self.seeker.id, 'listener_id': self.listener.id},
            content_type='application/json',
        )

        self.assertEqual(response.status_code, 201)
        payload = response.json()
        self.assertEqual(payload['status'], 'waiting')
        self.assertEqual(payload['seeker'], self.seeker.id)
        self.assertEqual(payload['listener'], self.listener.id)

    def test_create_session_rejects_unavailable_listener(self):
        self.listener.availability = 'busy'
        self.listener.save(update_fields=['availability'])

        response = self.client.post(
            reverse('session-create'),
            {'seeker_id': self.seeker.id, 'listener_id': self.listener.id},
            content_type='application/json',
        )

        self.assertEqual(response.status_code, 409)
        self.assertIn('unavailable', response.json()['detail'].lower())

    def test_register_user_rejects_invalid_role(self):
        response = self.client.post(
            reverse('user-register'),
            {
                'username': 'admin_user',
                'password': 'demo123',
                'email': 'admin@example.com',
                'first_name': 'Admin',
                'last_name': 'User',
                'role': 'admin',
            },
            content_type='application/json',
        )

        self.assertEqual(response.status_code, 400)
        self.assertIn('role', response.json())

    def test_register_user_rejects_duplicate_email_for_same_role(self):
        response = self.client.post(
            reverse('user-register'),
            {
                'username': 'another_seeker',
                'password': 'demo123',
                'email': 'seeker@example.com',
                'first_name': 'Another',
                'last_name': 'Seeker',
                'role': 'seeker',
            },
            content_type='application/json',
        )

        self.assertEqual(response.status_code, 400)
        self.assertIn('email', response.json())
